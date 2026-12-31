import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from './migrations';

export class AppDatabase {
  public readonly dbPath: string;
  private db: DatabaseSync | null = null;
  private dirty = false;
  private txDepth = 0;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
  }

  public get isDirty(): boolean {
    return this.dirty;
  }

  public markDirty(): void {
    this.dirty = true;
  }

  public clearDirty(): void {
    this.dirty = false;
  }

  public open(): void {
    if (this.db) {
      return;
    }
    if (this.dbPath !== ':memory:') {
      const dir = path.dirname(this.dbPath);
      fs.mkdirSync(dir, { recursive: true });
    }
    const db = new DatabaseSync(this.dbPath);
    try {
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec('PRAGMA foreign_keys = ON;');
      db.exec('PRAGMA busy_timeout = 5000;');
      runMigrations(db);
    } catch (err) {
      try {
        db.close();
      } catch {
        // Ignore close error while propagating open/migration failure
      }
      throw err;
    }
    this.db = db;
    this.txDepth = 0;
  }

  public close(): void {
    if (!this.db) {
      return;
    }
    this.db.close();
    this.db = null;
    this.txDepth = 0;
  }

  public getRawDb(): DatabaseSync {
    if (!this.db) {
      throw new Error('Cơ sở dữ liệu chưa được mở.');
    }
    return this.db;
  }

  public transaction<T>(fn: () => T): T {
    const db = this.getRawDb();
    const depth = this.txDepth;
    const isRoot = depth === 0;
    const savepointName = `sp_tx_${depth}`;

    if (isRoot) {
      db.exec('BEGIN IMMEDIATE');
    } else {
      db.exec(`SAVEPOINT ${savepointName}`);
    }
    this.txDepth = depth + 1;

    try {
      const result = fn();
      if (isRoot) {
        db.exec('COMMIT');
      } else {
        db.exec(`RELEASE SAVEPOINT ${savepointName}`);
      }
      return result;
    } catch (error) {
      try {
        if (isRoot) {
          db.exec('ROLLBACK');
        } else {
          db.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
          db.exec(`RELEASE SAVEPOINT ${savepointName}`);
        }
      } catch {
        // Preserve the original error if rollback also fails (e.g. transaction already closed by SQLite).
      }
      throw error;
    } finally {
      this.txDepth = depth;
    }
  }
}
