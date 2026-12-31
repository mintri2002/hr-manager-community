import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../../src/main/db/database';
import { runMigrations } from '../../src/main/db/migrations';
import {
  getSettings,
  saveSettings,
  suggestDefaultBackupDir,
} from '../../src/main/db/settings-repo';
import {
  cancelAdvance,
  createAdvance,
  createBatchAdvances,
  listAdvances,
  sumPaidOfficeAdvances,
  sumPaidOutsourcedAdvances,
} from '../../src/main/db/advances-repo';
import { DEFAULT_APP_SETTINGS } from '../../src/shared/types';

const EXPECTED_TABLES = [
  'app_settings',
  'payroll_periods',
  'office_employees',
  'office_employee_allowances',
  'office_attendance_daily',
  'annual_leave_balances',
  'leave_requests',
  'office_payroll_inputs',
  'office_payroll_snapshots',
  'projects',
  'project_rate_configs',
  'project_period_states',
  'outsourced_workers',
  'worker_project_assignments',
  'outsourced_attendance_daily',
  'outsourced_attendance_summary',
  'partner_reconciliations',
  'salary_advances',
  'outsourced_payroll_inputs',
  'outsourced_payroll_snapshots',
  'project_extra_costs',
];

const tempDirs: string[] = [];

function createTempAppDb(): AppDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hr_manager-hr-t2-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'hr_manager.db');
  const appDb = new AppDatabase(dbPath);
  appDb.open();
  return appDb;
}

function seedOfficeAndOutsourced(appDb: AppDatabase) {
  const raw = appDb.getRawDb();
  const now = '2026-12-01T00:00:00.000Z';

  const empRes = raw
    .prepare(
      `INSERT INTO office_employees (employee_code, full_name, status, start_date, created_at, updated_at)
       VALUES (?, ?, 'active', '2026-01-01', ?, ?)`,
    )
    .run('NV001', 'Nguyễn Văn An', now, now);
  const employeeId = Number(empRes.lastInsertRowid);

  const projARes = raw
    .prepare(
      `INSERT INTO projects (code, name, default_attendance_mode, status, created_at, updated_at)
       VALUES ('DA-A', 'Bộ phận / Dự án A', 'summary', 'active', ?, ?)`,
    )
    .run(now, now);
  const projectAId = Number(projARes.lastInsertRowid);

  const projBRes = raw
    .prepare(
      `INSERT INTO projects (code, name, default_attendance_mode, status, created_at, updated_at)
       VALUES ('DA-B', 'Bộ phận / Dự án B', 'summary', 'active', ?, ?)`,
    )
    .run(now, now);
  const projectBId = Number(projBRes.lastInsertRowid);

  const workerRes = raw
    .prepare(
      `INSERT INTO outsourced_workers (worker_code, full_name, status, created_at, updated_at)
       VALUES ('CN001', 'Trần Thị Bình', 'active', ?, ?)`,
    )
    .run(now, now);
  const workerId = Number(workerRes.lastInsertRowid);

  raw
    .prepare(
      `INSERT INTO worker_project_assignments (worker_id, project_id, factory_card_code, start_date, end_date, status, created_at, updated_at)
       VALUES (?, ?, 'CARD-A1', '2026-12-01', '2026-12-15', 'ended', ?, ?)`,
    )
    .run(workerId, projectAId, now, now);

  raw
    .prepare(
      `INSERT INTO worker_project_assignments (worker_id, project_id, factory_card_code, start_date, end_date, status, created_at, updated_at)
       VALUES (?, ?, 'CARD-B2', '2026-12-16', NULL, 'active', ?, ?)`,
    )
    .run(workerId, projectBId, now, now);

  return { employeeId, projectAId, projectBId, workerId };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('db schema, settings & salary advances', () => {
  it('test_migrations_create_all_21_tables_and_enforce_wal_fk', () => {
    const appDb = createTempAppDb();
    try {
      const raw = appDb.getRawDb();

      const tables = raw
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
        )
        .all() as Array<{ name: string }>;
      const tableNames = tables.map((t) => t.name);

      expect(tableNames.sort()).toEqual([...EXPECTED_TABLES].sort());
      expect(tableNames).toHaveLength(21);

      const fkRow = raw.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
      expect(fkRow.foreign_keys).toBe(1);

      const journalRow = raw.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
      expect(journalRow.journal_mode.toLowerCase()).toBe('wal');

      const summaryCols = (
        raw.prepare('PRAGMA table_info(outsourced_attendance_summary)').all() as Array<{
          name: string;
          notnull: number;
        }>
      );
      const nightShiftCol = summaryCols.find((c) => c.name === 'night_shift_count');
      const workDaysCol = summaryCols.find((c) => c.name === 'work_days_count');
      expect(nightShiftCol).toBeDefined();
      expect(nightShiftCol?.notnull).toBe(0);
      expect(workDaysCol).toBeDefined();
      expect(workDaysCol?.notnull).toBe(0);

      const versionBefore = (
        raw.prepare('PRAGMA user_version').get() as { user_version: number }
      ).user_version;
      expect(versionBefore).toBeGreaterThanOrEqual(1);

      // Running migrations a second time must be idempotent.
      expect(() => runMigrations(raw)).not.toThrow();
      const versionAfter = (
        raw.prepare('PRAGMA user_version').get() as { user_version: number }
      ).user_version;
      expect(versionAfter).toBe(versionBefore);

      // Foreign key enforcement check.
      expect(() =>
        raw
          .prepare(
            `INSERT INTO office_employee_allowances (employee_id, name, amount, calc_basis, created_at, updated_at)
             VALUES (99999, 'Ăn trưa', 500000, 'work_days', '2026-12-01', '2026-12-01')`,
          )
          .run(),
      ).toThrow();
    } finally {
      appDb.close();
    }
  });

  it('test_settings_round_trip_and_suggested_backup_dir', () => {
    const appDb = createTempAppDb();
    try {
      expect(appDb.isDirty).toBe(false);

      const defaults = getSettings(appDb);
      expect(defaults).toEqual(DEFAULT_APP_SETTINGS);
      expect(defaults.roundingStep).toBe(1);
      expect(defaults.maxBackups).toBe(30);
      expect(defaults.autoBackupOnClose).toBe(true);
      expect(defaults.capOfficeRateRatio).toBe(true);
      expect(defaults.workSchedule).toBe('mon_sat');

      const saved = saveSettings(appDb, {
        roundingStep: 1000,
        maxBackups: 45,
        company: {
          ...defaults.company,
          name: 'HR Manager JSC',
          taxCode: '0123456789',
        },
        backupDir: 'D:\\MyBackups\\Nội bộ',
        hasCompletedBackupSetup: true,
      });

      expect(appDb.isDirty).toBe(true);
      expect(saved.roundingStep).toBe(1000);
      expect(saved.maxBackups).toBe(45);
      expect(saved.company.name).toBe('HR Manager JSC');
      expect(saved.company.taxCode).toBe('0123456789');
      expect(saved.backupDir).toBe('D:\\MyBackups\\Nội bộ');
      expect(saved.hasCompletedBackupSetup).toBe(true);

      appDb.clearDirty();
      expect(appDb.isDirty).toBe(false);

      const reloaded = getSettings(appDb);
      expect(reloaded).toEqual(saved);

      const partialUpdate = saveSettings(appDb, { workSchedule: 'mon_fri' });
      expect(partialUpdate.workSchedule).toBe('mon_fri');
      expect(partialUpdate.roundingStep).toBe(1000);
      expect(partialUpdate.company.name).toBe('HR Manager JSC');
      expect(appDb.isDirty).toBe(true);

      const suggested = suggestDefaultBackupDir();
      if (fs.existsSync('D:\\')) {
        expect(suggested).toBe('D:\\HR_Manager_Backups');
      } else {
        expect(suggested).toBe(path.join(os.homedir(), 'Documents', 'HR_Manager_Backups'));
      }
      expect(suggested.toLowerCase()).not.toContain('d:\\antigravity');
    } finally {
      appDb.close();
    }
  });

  it('test_outsourced_advances_strictly_scoped_by_worker_and_project', () => {
    const appDb = createTempAppDb();
    try {
      const { employeeId, projectAId, projectBId, workerId } = seedOfficeAndOutsourced(appDb);

      // Office advance
      const officeAdv = createAdvance(appDb, {
        scope: 'office',
        employeeId,
        workerId: null,
        projectId: null,
        periodMonth: '2026-12',
        advanceDate: '2026-12-10',
        amount: 2_000_000,
        method: 'bank_transfer',
        note: 'Ứng lương VP đợt 1',
      });
      expect(officeAdv.status).toBe('paid');
      expect(officeAdv.personCode).toBe('NV001');
      expect(appDb.isDirty).toBe(true);
      expect(sumPaidOfficeAdvances(appDb, '2026-12', employeeId)).toBe(2_000_000);

      // Outsourced advances across two projects for the same transferred worker
      const advA = createAdvance(appDb, {
        scope: 'outsourced',
        employeeId: null,
        workerId,
        projectId: projectAId,
        periodMonth: '2026-12',
        advanceDate: '2026-12-08',
        amount: 500_000,
        method: 'cash',
        note: 'Ứng dự án A',
      });

      const advACancelled = createAdvance(appDb, {
        scope: 'outsourced',
        employeeId: null,
        workerId,
        projectId: projectAId,
        periodMonth: '2026-12',
        advanceDate: '2026-12-09',
        amount: 200_000,
        method: 'cash',
        note: 'Phiếu nhập nhầm',
      });
      cancelAdvance(appDb, advACancelled.id);

      createBatchAdvances(appDb, [
        {
          scope: 'outsourced',
          employeeId: null,
          workerId,
          projectId: projectBId,
          periodMonth: '2026-12',
          advanceDate: '2026-12-20',
          amount: 300_000,
          method: 'bank_transfer',
          note: 'Ứng dự án B',
        },
      ]);

      expect(advA.amount).toBe(500_000);
      expect(sumPaidOutsourcedAdvances(appDb, '2026-12', workerId, projectAId)).toBe(500_000);
      expect(sumPaidOutsourcedAdvances(appDb, '2026-12', workerId, projectBId)).toBe(300_000);

      // Cancelled advance must be excluded from sums, but still visible in unfiltered list.
      const all = listAdvances(appDb, { month: '2026-12' });
      expect(all).toHaveLength(4);
      const paidProjectA = listAdvances(appDb, {
        month: '2026-12',
        scope: 'outsourced',
        projectId: projectAId,
        status: 'paid',
      });
      expect(paidProjectA).toHaveLength(1);
      expect(paidProjectA[0].amount).toBe(500_000);
    } finally {
      appDb.close();
    }
  });

  it('test_advance_mutation_blocked_when_period_locked', () => {
    const appDb = createTempAppDb();
    try {
      const { employeeId, projectAId, workerId } = seedOfficeAndOutsourced(appDb);
      const raw = appDb.getRawDb();
      const now = '2026-12-31T00:00:00.000Z';

      // Create valid advances while periods are unlocked
      const officeAdv = createAdvance(appDb, {
        scope: 'office',
        employeeId,
        workerId: null,
        projectId: null,
        periodMonth: '2026-11',
        advanceDate: '2026-11-15',
        amount: 1_000_000,
        method: 'bank_transfer',
        note: '',
      });
      const outAdv = createAdvance(appDb, {
        scope: 'outsourced',
        employeeId: null,
        workerId,
        projectId: projectAId,
        periodMonth: '2026-11',
        advanceDate: '2026-11-15',
        amount: 400_000,
        method: 'cash',
        note: '',
      });

      // Lock office and project periods for 2026-11
      raw
        .prepare(
          `INSERT INTO payroll_periods (month, office_standard_days, office_status, locked_at, created_at, updated_at)
           VALUES ('2026-11', 25, 'locked', ?, ?, ?)`,
        )
        .run(now, now, now);

      raw
        .prepare(
          `INSERT INTO project_period_states (project_id, month, attendance_mode, status, locked_at, created_at, updated_at)
           VALUES (?, '2026-11', 'summary', 'locked', ?, ?, ?)`,
        )
        .run(projectAId, now, now, now);

      // Office create & cancel blocked
      expect(() =>
        createAdvance(appDb, {
          scope: 'office',
          employeeId,
          workerId: null,
          projectId: null,
          periodMonth: '2026-11',
          advanceDate: '2026-11-20',
          amount: 500_000,
          method: 'cash',
          note: '',
        }),
      ).toThrow(/đã chốt/);
      expect(() => cancelAdvance(appDb, officeAdv.id)).toThrow(/đã chốt/);

      // Outsourced create, batch create & cancel blocked
      expect(() =>
        createAdvance(appDb, {
          scope: 'outsourced',
          employeeId: null,
          workerId,
          projectId: projectAId,
          periodMonth: '2026-11',
          advanceDate: '2026-11-20',
          amount: 500_000,
          method: 'cash',
          note: '',
        }),
      ).toThrow(/đã chốt/);

      expect(() =>
        createBatchAdvances(appDb, [
          {
            scope: 'outsourced',
            employeeId: null,
            workerId,
            projectId: projectAId,
            periodMonth: '2026-11',
            advanceDate: '2026-11-20',
            amount: 300_000,
            method: 'cash',
            note: '',
          },
        ]),
      ).toThrow(/đã chốt/);

      expect(() => cancelAdvance(appDb, outAdv.id)).toThrow(/đã chốt/);
    } finally {
      appDb.close();
    }
  });

  it('test_transaction_restores_txdepth_and_rolls_back_savepoints_cleanly', () => {
    const appDb = createTempAppDb();
    try {
      const raw = appDb.getRawDb();
      const now = '2026-12-01T00:00:00.000Z';

      // Outer transaction commits even when an inner savepoint throws and is caught.
      appDb.transaction(() => {
        raw
          .prepare(
            `INSERT INTO projects (code, name, default_attendance_mode, status, created_at, updated_at)
             VALUES ('DA-OUTER', 'Outer Project', 'summary', 'active', ?, ?)`,
          )
          .run(now, now);

        expect(() =>
          appDb.transaction(() => {
            raw
              .prepare(
                `INSERT INTO projects (code, name, default_attendance_mode, status, created_at, updated_at)
                 VALUES ('DA-INNER', 'Inner Project', 'summary', 'active', ?, ?)`,
              )
              .run(now, now);
            throw new Error('inner failure');
          }),
        ).toThrow('inner failure');

        // A second nested transaction after the failed savepoint must still work cleanly.
        appDb.transaction(() => {
          raw
            .prepare(
              `INSERT INTO projects (code, name, default_attendance_mode, status, created_at, updated_at)
               VALUES ('DA-INNER-OK', 'Inner OK Project', 'summary', 'active', ?, ?)`,
            )
            .run(now, now);
        });
      });

      const codes = (
        raw.prepare('SELECT code FROM projects ORDER BY code').all() as Array<{ code: string }>
      ).map((r) => r.code);
      expect(codes).toEqual(['DA-INNER-OK', 'DA-OUTER']);

      // Simulate COMMIT failure and verify txDepth does not go negative.
      const originalExec = raw.exec.bind(raw);
      raw.exec = (sql: string) => {
        if (sql === 'COMMIT') {
          throw new Error('simulated commit failure');
        }
        return originalExec(sql);
      };
      expect(() =>
        appDb.transaction(() => {
          raw
            .prepare(
              `INSERT INTO projects (code, name, default_attendance_mode, status, created_at, updated_at)
               VALUES ('DA-COMMIT-FAIL', 'Commit Fail', 'summary', 'active', ?, ?)`,
            )
            .run(now, now);
        }),
      ).toThrow('simulated commit failure');
      raw.exec = originalExec;

      // Subsequent root transaction must still begin/commit at depth 0 (not stuck as savepoint).
      appDb.transaction(() => {
        raw
          .prepare(
            `INSERT INTO projects (code, name, default_attendance_mode, status, created_at, updated_at)
             VALUES ('DA-AFTER', 'After Failure', 'summary', 'active', ?, ?)`,
          )
          .run(now, now);
      });
      const codesAfter = (
        raw.prepare('SELECT code FROM projects ORDER BY code').all() as Array<{ code: string }>
      ).map((r) => r.code);
      expect(codesAfter).toEqual(['DA-AFTER', 'DA-INNER-OK', 'DA-OUTER']);
    } finally {
      appDb.close();
    }
  });

  it('test_salary_advances_fk_restricts_deleting_referenced_entities', () => {
    const appDb = createTempAppDb();
    try {
      const { employeeId, projectAId, workerId } = seedOfficeAndOutsourced(appDb);
      const raw = appDb.getRawDb();

      createAdvance(appDb, {
        scope: 'office',
        employeeId,
        workerId: null,
        projectId: null,
        periodMonth: '2026-12',
        advanceDate: '2026-12-10',
        amount: 1_000_000,
        method: 'bank_transfer',
        note: 'VP',
      });

      createAdvance(appDb, {
        scope: 'outsourced',
        employeeId: null,
        workerId,
        projectId: projectAId,
        periodMonth: '2026-12',
        advanceDate: '2026-12-10',
        amount: 500_000,
        method: 'cash',
        note: 'DA-A',
      });

      expect(() => raw.prepare('DELETE FROM projects WHERE id = ?').run(projectAId)).toThrow();
      expect(() => raw.prepare('DELETE FROM outsourced_workers WHERE id = ?').run(workerId)).toThrow();
      expect(() => raw.prepare('DELETE FROM office_employees WHERE id = ?').run(employeeId)).toThrow();

      // Advance rows remain intact and correctly scoped.
      expect(sumPaidOutsourcedAdvances(appDb, '2026-12', workerId, projectAId)).toBe(500_000);
      expect(sumPaidOfficeAdvances(appDb, '2026-12', employeeId)).toBe(1_000_000);
    } finally {
      appDb.close();
    }
  });
});
