import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BackupErrorCode, BackupFileInfo, BackupResult } from '../../shared/types';
import type { AppDatabase } from '../db/database';
import { getSettings } from '../db/settings-repo';

const BACKUP_FILE_REGEX = /^hr_manager_(\d{4}-\d{2}-\d{2}_\d{6})(?:_(\d+))?\.db$/;
const SQLITE_MAGIC_HEADER = Buffer.from('SQLite format 3\0', 'ascii');
const DEFAULT_MAX_BACKUPS = 30;

export type ServiceBackupResult = BackupResult & { error?: string };

export interface BackupHealthResult {
  ok: boolean;
  error?: string;
}

export interface BackupIntegrityResult {
  ok: boolean;
  error?: string;
}

export interface RestoreResult {
  ok: boolean;
  safetyBackupPath?: string;
  errorCode?: BackupErrorCode;
  dir?: string;
  message?: string;
  error?: string;
}

function escapeSqliteStringLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function formatBackupTimestamp(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}_${hh}${mi}${ss}`;
}

function buildUniqueBackupPath(targetDir: string, now: Date): { fileName: string; filePath: string } {
  const baseStamp = formatBackupTimestamp(now);
  let maxSeq = -1;
  try {
    for (const entry of fs.readdirSync(targetDir)) {
      const match = BACKUP_FILE_REGEX.exec(entry);
      if (match && match[1] === baseStamp) {
        const seq = match[2] ? Number(match[2]) : 0;
        if (seq > maxSeq) {
          maxSeq = seq;
        }
      }
    }
  } catch {
    // Directory already verified healthy; fall back to existence loop below
  }

  let seq = maxSeq + 1;
  while (true) {
    const fileName =
      seq === 0
        ? `hr_manager_${baseStamp}.db`
        : `hr_manager_${baseStamp}_${seq}.db`;
    const filePath = path.join(targetDir, fileName);
    if (!fs.existsSync(filePath)) {
      return { fileName, filePath };
    }
    seq += 1;
  }
}

function compareBackupFileNamesDesc(a: string, b: string): number {
  const matchA = BACKUP_FILE_REGEX.exec(a);
  const matchB = BACKUP_FILE_REGEX.exec(b);
  if (matchA && matchB) {
    const tsCmp = matchB[1].localeCompare(matchA[1]);
    if (tsCmp !== 0) return tsCmp;
    const seqA = matchA[2] ? Number(matchA[2]) : 0;
    const seqB = matchB[2] ? Number(matchB[2]) : 0;
    return seqB - seqA;
  }
  return b.localeCompare(a);
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return String(err);
}

function safeUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort cleanup
  }
}

function buildBackupError(
  errorCode: BackupErrorCode,
  message: string,
  dir?: string,
): ServiceBackupResult {
  return {
    ok: false,
    errorCode,
    dir,
    message,
    error: message,
  };
}

export function checkBackupDirHealth(dir: string): BackupHealthResult {
  if (typeof dir !== 'string' || dir.trim().length === 0) {
    return {
      ok: false,
      error: 'Chưa chọn thư mục sao lưu.',
    };
  }

  let stats: fs.Stats;
  try {
    stats = fs.statSync(dir);
  } catch (err) {
    return {
      ok: false,
      error: `Thư mục sao lưu không tồn tại hoặc không thể truy cập: ${formatErrorMessage(err)}`,
    };
  }

  if (!stats.isDirectory()) {
    return {
      ok: false,
      error: 'Đường dẫn sao lưu không phải là thư mục hợp lệ.',
    };
  }

  const probeName = `.hr_manager_write_probe_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2)}.tmp`;
  const probePath = path.join(dir, probeName);
  try {
    const fd = fs.openSync(probePath, 'wx');
    try {
      fs.writeSync(fd, 'ok');
    } finally {
      fs.closeSync(fd);
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: `Không có quyền ghi vào thư mục sao lưu: ${formatErrorMessage(err)}`,
    };
  } finally {
    safeUnlink(probePath);
  }
}

export function listBackups(targetDir: string): BackupFileInfo[] {
  if (typeof targetDir !== 'string' || targetDir.trim().length === 0) {
    return [];
  }

  let entries: string[];
  try {
    entries = fs.readdirSync(targetDir);
  } catch {
    return [];
  }

  const items: BackupFileInfo[] = [];
  for (const fileName of entries) {
    if (!BACKUP_FILE_REGEX.test(fileName)) {
      continue;
    }
    const filePath = path.join(targetDir, fileName);
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) {
        continue;
      }
      items.push({
        fileName,
        filePath,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      });
    } catch {
      // Skip files that disappeared or cannot be stat'd
    }
  }

  items.sort((a, b) => compareBackupFileNamesDesc(a.fileName, b.fileName));
  return items;
}

function rotateBackups(targetDir: string, maxBackups: number): void {
  const limit =
    Number.isFinite(maxBackups) && maxBackups >= 1
      ? Math.floor(maxBackups)
      : DEFAULT_MAX_BACKUPS;
  const backups = listBackups(targetDir);
  const toDelete = backups.slice(limit);
  for (const item of toDelete) {
    safeUnlink(item.filePath);
  }
}

function createBackupInternal(
  appDb: AppDatabase,
  targetDir: string,
  maxBackups: number,
  skipRotation: boolean,
): ServiceBackupResult {
  const health = checkBackupDirHealth(targetDir);
  if (!health.ok) {
    return buildBackupError(
      'BACKUP_DIR_UNAVAILABLE',
      health.error ?? 'Thư mục sao lưu không khả dụng.',
      targetDir,
    );
  }

  const now = new Date();
  const { fileName, filePath } = buildUniqueBackupPath(targetDir, now);
  const escapedPath = escapeSqliteStringLiteral(filePath);

  try {
    const raw = appDb.getRawDb();
    raw.exec(`VACUUM INTO '${escapedPath}'`);
    const stat = fs.statSync(filePath);
    if (!skipRotation) {
      rotateBackups(targetDir, maxBackups);
      appDb.clearDirty();
    }
    return {
      ok: true,
      fileName,
      filePath,
      sizeBytes: stat.size,
      createdAt: now.toISOString(),
      dir: targetDir,
    };
  } catch (err) {
    safeUnlink(filePath);
    return buildBackupError(
      'BACKUP_FAILED',
      `Không thể tạo bản sao lưu: ${formatErrorMessage(err)}`,
      targetDir,
    );
  }
}

export function createBackup(
  appDb: AppDatabase,
  targetDir: string,
  maxBackups: number = DEFAULT_MAX_BACKUPS,
): ServiceBackupResult {
  return createBackupInternal(appDb, targetDir, maxBackups, false);
}

export function verifyBackupIntegrity(filePath: string): BackupIntegrityResult {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    return { ok: false, error: 'Đường dẫn file sao lưu không hợp lệ.' };
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch (err) {
    return {
      ok: false,
      error: `Không tìm thấy file sao lưu: ${formatErrorMessage(err)}`,
    };
  }

  if (!stat.isFile() || stat.size < SQLITE_MAGIC_HEADER.length) {
    return {
      ok: false,
      error: 'File sao lưu trống hoặc không đúng định dạng SQLite.',
    };
  }

  try {
    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(SQLITE_MAGIC_HEADER.length);
    try {
      const bytesRead = fs.readSync(fd, header, 0, header.length, 0);
      if (bytesRead < header.length || !header.equals(SQLITE_MAGIC_HEADER)) {
        return {
          ok: false,
          error: 'File sao lưu không phải định dạng cơ sở dữ liệu SQLite hợp lệ.',
        };
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    return {
      ok: false,
      error: `Không thể đọc file sao lưu: ${formatErrorMessage(err)}`,
    };
  }

  let conn: DatabaseSync | null = null;
  try {
    conn = new DatabaseSync(filePath, { readOnly: true });
    const rows = conn.prepare('PRAGMA integrity_check').all() as Array<{
      integrity_check?: string;
    }>;
    if (rows.length === 0) {
      return {
        ok: false,
        error: 'Kiểm tra toàn vẹn file sao lưu không trả về kết quả.',
      };
    }
    const failures = rows
      .map((r) => String(r.integrity_check ?? '').trim())
      .filter((msg) => msg.toLowerCase() !== 'ok');
    if (failures.length > 0) {
      return {
        ok: false,
        error: `File sao lưu bị hỏng: ${failures.join('; ')}`,
      };
    }
    const settingsTable = conn
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_settings'")
      .get() as { name?: string } | undefined;
    const userVersionRow = conn.prepare('PRAGMA user_version').get() as
      | { user_version?: number }
      | undefined;
    const userVersion = Number(userVersionRow?.user_version ?? 0);
    if (!settingsTable?.name || userVersion < 1) {
      return {
        ok: false,
        error: 'File SQLite không phải bản sao lưu hợp lệ của HR Manager Community.',
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: `File sao lưu bị hỏng hoặc không thể mở: ${formatErrorMessage(err)}`,
    };
  } finally {
    if (conn) {
      try {
        conn.close();
      } catch {
        // Ignore close error on read-only handle
      }
    }
  }
}

export function restoreFromBackup(
  appDb: AppDatabase,
  backupFilePath: string,
  safetyBackupDir: string | null,
): RestoreResult {
  // Always verify backup integrity BEFORE touching the live database.
  const integrity = verifyBackupIntegrity(backupFilePath);
  if (!integrity.ok) {
    const msg = integrity.error ?? 'File sao lưu bị hỏng hoặc không đúng định dạng SQLite.';
    return {
      ok: false,
      errorCode: 'INVALID_BACKUP_FILE',
      message: msg,
      error: msg,
    };
  }

  if (appDb.dbPath === ':memory:') {
    const msg = 'Không thể khôi phục trực tiếp lên cơ sở dữ liệu tạm trong bộ nhớ.';
    return {
      ok: false,
      errorCode: 'BACKUP_FAILED',
      message: msg,
      error: msg,
    };
  }

  const norm = (p: string): string =>
    process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p);
  if (norm(backupFilePath) === norm(appDb.dbPath)) {
    const msg = 'Không thể khôi phục file cơ sở dữ liệu đang chạy lên chính nó.';
    return {
      ok: false,
      errorCode: 'INVALID_BACKUP_FILE',
      message: msg,
      error: msg,
    };
  }

  let safetyBackupPath: string | undefined;
  if (safetyBackupDir !== null) {
    const maxBackups = getSettings(appDb).maxBackups;
    const safetyRes = createBackupInternal(appDb, safetyBackupDir, maxBackups, true);
    if (!safetyRes.ok || !safetyRes.filePath) {
      const msg =
        safetyRes.error ??
        safetyRes.message ??
        'Không thể tạo bản sao lưu an toàn trước khi khôi phục.';
      return {
        ok: false,
        errorCode: safetyRes.errorCode ?? 'BACKUP_DIR_UNAVAILABLE',
        dir: safetyBackupDir,
        message: msg,
        error: msg,
      };
    }
    safetyBackupPath = safetyRes.filePath;
  }

  const liveDir = path.dirname(appDb.dbPath);
  const swapTag = `${process.pid}_${Date.now()}`;
  const stagedPath = `${appDb.dbPath}.restore_tmp_${swapTag}`;
  const prevPath = `${appDb.dbPath}.prev_${swapTag}`;
  const walPath = `${appDb.dbPath}-wal`;
  const shmPath = `${appDb.dbPath}-shm`;

  try {
    fs.mkdirSync(liveDir, { recursive: true });
    fs.copyFileSync(backupFilePath, stagedPath);
  } catch (err) {
    safeUnlink(stagedPath);
    const msg = `Không thể chuẩn bị file khôi phục: ${formatErrorMessage(err)}`;
    return {
      ok: false,
      safetyBackupPath,
      errorCode: 'BACKUP_FAILED',
      message: msg,
      error: msg,
    };
  }

  let movedLiveToPrev = false;
  let movedStagedToLive = false;

  try {
    appDb.close();

    // Remove stale WAL/SHM explicitly; abort if either remains so SQLite never replays old WAL over the restored DB.
    for (const sidecarPath of [walPath, shmPath]) {
      if (fs.existsSync(sidecarPath)) {
        try {
          fs.unlinkSync(sidecarPath);
        } catch (err) {
          throw new Error(
            `Không thể xóa file tạm WAL/SHM (${path.basename(sidecarPath)}): ${formatErrorMessage(err)}`,
          );
        }
        if (fs.existsSync(sidecarPath)) {
          throw new Error(
            `File tạm WAL/SHM (${path.basename(sidecarPath)}) vẫn còn tồn tại sau khi xóa.`,
          );
        }
      }
    }

    // Atomic swap via temp .prev rename (no non-atomic copyFileSync fallback).
    if (fs.existsSync(appDb.dbPath)) {
      fs.renameSync(appDb.dbPath, prevPath);
      movedLiveToPrev = true;
    }

    fs.renameSync(stagedPath, appDb.dbPath);
    movedStagedToLive = true;

    appDb.open();
    appDb.clearDirty();

    // Delete .prev only after the restored DB opens cleanly.
    if (movedLiveToPrev) {
      safeUnlink(prevPath);
    }

    return {
      ok: true,
      safetyBackupPath,
    };
  } catch (err) {
    if (movedLiveToPrev && fs.existsSync(prevPath)) {
      try {
        if (movedStagedToLive && fs.existsSync(appDb.dbPath)) {
          safeUnlink(appDb.dbPath);
        }
        fs.renameSync(prevPath, appDb.dbPath);
        movedLiveToPrev = false;
      } catch {
        // Keep prevPath intact for recovery if rollback rename fails.
      }
    }
    safeUnlink(stagedPath);
    try {
      appDb.open();
    } catch {
      // Preserve original restore error
    }
    const msg = `Khôi phục cơ sở dữ liệu thất bại: ${formatErrorMessage(err)}`;
    return {
      ok: false,
      safetyBackupPath,
      errorCode: 'BACKUP_FAILED',
      message: msg,
      error: msg,
    };
  }
}
