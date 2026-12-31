import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../../src/main/db/database';
import { clearAllBusinessData, seedDemoData } from '../../src/main/db/demo-seed';
import {
  listLeaveRequests,
  listOfficeEmployees,
  saveOfficeEmployee,
} from '../../src/main/db/office-repo';
import {
  getPartnerReconciliations,
  getProjectPeriodState,
  getProjectRateConfig,
  listProjectExtraCosts,
  listProjects,
  listWorkers,
} from '../../src/main/db/outsourced-repo';
import { listAdvances } from '../../src/main/db/advances-repo';
import { getSettings, saveSettings } from '../../src/main/db/settings-repo';
import {
  checkBackupDirHealth,
  createBackup,
  listBackups,
  restoreFromBackup,
  verifyBackupIntegrity,
} from '../../src/main/services/backup-service';

const BUSINESS_TABLES = [
  'payroll_periods',
  'office_employees',
  'office_employee_allowances',
  'leave_requests',
  'office_attendance_daily',
  'annual_leave_balances',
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

function createTempDir(prefix = 'vb-hr-backup-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sampleOfficeEmployee(code: string, name: string) {
  return {
    employeeCode: code,
    fullName: name,
    department: 'Nhân sự',
    position: 'Chuyên viên',
    phone: '0901234567',
    citizenId: '079099001122',
    bankAccount: '1234567890',
    bankName: 'Vietcombank',
    startDate: '2026-01-01',
    endDate: null,
    status: 'active' as const,
    baseSalary: 12_000_000,
    insuranceSalary: 6_000_000,
    insuranceEnabled: true,
    bhxhRate: 8,
    bhytRate: 1.5,
    bhtnRate: 1,
    fixedDeduction: 0,
    kpiMode: 'percent' as const,
    kpiBaseAmount: 2_000_000,
    annualLeaveQuota: 12,
    allowances: [],
    note: '',
  };
}

describe('backup-service & demo-seed', () => {
  let tmpRoot: string;
  let dbPath: string;
  let appDb: AppDatabase;

  beforeEach(() => {
    tmpRoot = createTempDir();
    dbPath = path.join(tmpRoot, 'live', 'hr_manager.db');
    appDb = new AppDatabase(dbPath);
    appDb.open();
  });

  afterEach(() => {
    appDb.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('test_backup_handles_spaces_vietnamese_accents_and_apostrophes', () => {
    saveOfficeEmployee(appDb, sampleOfficeEmployee('NV-01', "Nguyễn O'Brien Văn A"));
    appDb.markDirty();

    const specialDir = path.join(tmpRoot, "Sao lưu Vie'Bravo (Nhân sự)");
    fs.mkdirSync(specialDir, { recursive: true });

    const health = checkBackupDirHealth(specialDir);
    expect(health.ok).toBe(true);

    const result = createBackup(appDb, specialDir, 30);
    expect(result.ok).toBe(true);
    expect(result.filePath).toBeTruthy();
    expect(result.fileName).toMatch(/^hr_manager_\d{4}-\d{2}-\d{2}_\d{6}(?:_\d+)?\.db$/);
    expect(fs.existsSync(result.filePath!)).toBe(true);

    const integrity = verifyBackupIntegrity(result.filePath!);
    expect(integrity.ok).toBe(true);

    // Verify WAL-mode committed row is actually present in the backup snapshot
    const backupConn = new DatabaseSync(result.filePath!, { readOnly: true });
    try {
      const row = backupConn
        .prepare('SELECT full_name FROM office_employees WHERE employee_code = ?')
        .get('NV-01') as { full_name: string } | undefined;
      expect(row?.full_name).toBe("Nguyễn O'Brien Văn A");
    } finally {
      backupConn.close();
    }
  });

  it('test_backup_rotation_keeps_only_max_backups_and_ignores_unrelated_files', () => {
    const backupDir = path.join(tmpRoot, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });

    const notesPath = path.join(backupDir, 'notes.txt');
    fs.writeFileSync(notesPath, 'do not delete this file', 'utf-8');
    const otherDbPath = path.join(backupDir, 'other_app_backup.db');
    fs.writeFileSync(otherDbPath, 'unrelated', 'utf-8');

    const createdFiles: string[] = [];
    for (let i = 1; i <= 5; i++) {
      saveOfficeEmployee(appDb, sampleOfficeEmployee(`NV-0${i}`, `Nhân viên ${i}`));
      const res = createBackup(appDb, backupDir, 3);
      expect(res.ok).toBe(true);
      createdFiles.push(res.fileName!);
    }

    const remaining = listBackups(backupDir);
    expect(remaining).toHaveLength(3);
    expect(remaining.map((f) => f.fileName)).toEqual([
      createdFiles[4],
      createdFiles[3],
      createdFiles[2],
    ]);

    expect(fs.existsSync(notesPath)).toBe(true);
    expect(fs.existsSync(otherDbPath)).toBe(true);
  });

  it('test_backup_returns_structured_error_when_dir_unavailable', () => {
    const emptyRes = createBackup(appDb, '', 30);
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.errorCode).toBe('BACKUP_DIR_UNAVAILABLE');
    expect(emptyRes.error).toBeTruthy();

    const deletedDir = path.join(tmpRoot, 'does-not-exist', 'nested');
    const missingRes = createBackup(appDb, deletedDir, 30);
    expect(missingRes.ok).toBe(false);
    expect(missingRes.errorCode).toBe('BACKUP_DIR_UNAVAILABLE');
    expect(missingRes.error).toBeTruthy();
    expect(missingRes.dir).toBe(deletedDir);

    const fileAsDir = path.join(tmpRoot, 'not-a-directory.txt');
    fs.writeFileSync(fileAsDir, 'x', 'utf-8');
    const fileRes = createBackup(appDb, fileAsDir, 30);
    expect(fileRes.ok).toBe(false);
    expect(fileRes.errorCode).toBe('BACKUP_DIR_UNAVAILABLE');
    expect(fileRes.error).toBeTruthy();

    const badDrive = 'Z:\\__hr_manager_nonexistent_drive__\\Backups';
    if (!fs.existsSync('Z:\\')) {
      const driveRes = createBackup(appDb, badDrive, 30);
      expect(driveRes.ok).toBe(false);
      expect(driveRes.errorCode).toBe('BACKUP_DIR_UNAVAILABLE');
      expect(driveRes.error).toBeTruthy();
    }
  });

  it('test_restore_rejects_corrupted_file_and_leaves_live_db_intact', () => {
    saveOfficeEmployee(appDb, sampleOfficeEmployee('NV-SAFE', 'Nhân viên An Toàn'));

    const corruptFile = path.join(tmpRoot, 'corrupt.db');
    fs.writeFileSync(corruptFile, 'NOT A VALID SQLITE DATABASE AT ALL!!!', 'utf-8');

    const emptyFile = path.join(tmpRoot, 'empty.db');
    fs.writeFileSync(emptyFile, '', 'utf-8');

    const safetyDir = path.join(tmpRoot, 'safety');
    fs.mkdirSync(safetyDir, { recursive: true });

    const corruptIntegrity = verifyBackupIntegrity(corruptFile);
    expect(corruptIntegrity.ok).toBe(false);

    const resCorrupt = restoreFromBackup(appDb, corruptFile, safetyDir);
    expect(resCorrupt.ok).toBe(false);
    expect(resCorrupt.errorCode).toBe('INVALID_BACKUP_FILE');
    expect(resCorrupt.error).toBeTruthy();

    const resEmpty = restoreFromBackup(appDb, emptyFile, safetyDir);
    expect(resEmpty.ok).toBe(false);
    expect(resEmpty.errorCode).toBe('INVALID_BACKUP_FILE');
    expect(resEmpty.error).toBeTruthy();

    // Valid SQLite header with corrupted body pages -> must fail PRAGMA integrity_check
    const validDir = path.join(tmpRoot, 'valid-for-corrupt');
    fs.mkdirSync(validDir, { recursive: true });
    const validSnap = createBackup(appDb, validDir, 30);
    expect(validSnap.ok).toBe(true);

    const bodyCorruptFile = path.join(tmpRoot, 'body-corrupt.db');
    const buf = fs.readFileSync(validSnap.filePath!);
    expect(buf.subarray(0, 16).toString('ascii')).toBe('SQLite format 3\0');
    // Corrupt bytes inside body page (keeping the 16-byte header and page metadata intact)
    const corruptStart = Math.min(4096, Math.floor(buf.length / 2));
    buf.fill(0xff, corruptStart, Math.min(corruptStart + 512, buf.length));
    fs.writeFileSync(bodyCorruptFile, buf);

    const bodyIntegrity = verifyBackupIntegrity(bodyCorruptFile);
    expect(bodyIntegrity.ok).toBe(false);
    expect(bodyIntegrity.error).toBeTruthy();
    expect(bodyIntegrity.error).not.toContain('không phải định dạng cơ sở dữ liệu SQLite');

    const resBodyCorrupt = restoreFromBackup(appDb, bodyCorruptFile, safetyDir);
    expect(resBodyCorrupt.ok).toBe(false);
    expect(resBodyCorrupt.errorCode).toBe('INVALID_BACKUP_FILE');
    expect(resBodyCorrupt.error).toBeTruthy();

    // Live DB must be completely untouched
    const emps = listOfficeEmployees(appDb);
    expect(emps).toHaveLength(1);
    expect(emps[0].employeeCode).toBe('NV-SAFE');
  });

  it('test_restore_creates_safety_backup_and_restores_full_data', () => {
    const backupDir = path.join(tmpRoot, 'backups');
    const safetyDir = path.join(tmpRoot, 'safety');
    fs.mkdirSync(backupDir, { recursive: true });
    fs.mkdirSync(safetyDir, { recursive: true });

    saveOfficeEmployee(appDb, sampleOfficeEmployee('NV-OLD', 'Nhân viên Bản Cũ'));
    const snap = createBackup(appDb, backupDir, 30);
    expect(snap.ok).toBe(true);

    // Mutate live DB after snapshot
    saveOfficeEmployee(appDb, sampleOfficeEmployee('NV-NEW', 'Nhân viên Bản Mới'));
    expect(listOfficeEmployees(appDb)).toHaveLength(2);

    // Unavailable safety backup dir must fail cleanly (not silently ignore)
    const missingSafetyDir = path.join(tmpRoot, 'missing-safety');
    const blockedRestore = restoreFromBackup(appDb, snap.filePath!, missingSafetyDir);
    expect(blockedRestore.ok).toBe(false);
    expect(blockedRestore.errorCode).toBe('BACKUP_DIR_UNAVAILABLE');
    expect(listOfficeEmployees(appDb)).toHaveLength(2);

    // Valid restore creates safety backup and restores old snapshot
    const restored = restoreFromBackup(appDb, snap.filePath!, safetyDir);
    expect(restored.ok).toBe(true);
    expect(restored.safetyBackupPath).toBeTruthy();
    expect(fs.existsSync(restored.safetyBackupPath!)).toBe(true);

    const empsAfter = listOfficeEmployees(appDb);
    expect(empsAfter).toHaveLength(1);
    expect(empsAfter[0].employeeCode).toBe('NV-OLD');

    // Safety backup must contain the pre-restore state (2 employees)
    const safetyConn = new DatabaseSync(restored.safetyBackupPath!, { readOnly: true });
    try {
      const countRow = safetyConn
        .prepare('SELECT COUNT(*) AS cnt FROM office_employees')
        .get() as { cnt: number };
      expect(countRow.cnt).toBe(2);
    } finally {
      safetyConn.close();
    }

    // Explicit null safetyBackupDir skips safety backup cleanly
    saveOfficeEmployee(appDb, sampleOfficeEmployee('NV-TEMP', 'Tạm thời'));
    const restoredNoSafety = restoreFromBackup(appDb, snap.filePath!, null);
    expect(restoredNoSafety.ok).toBe(true);
    expect(restoredNoSafety.safetyBackupPath).toBeUndefined();
    expect(listOfficeEmployees(appDb).map((e) => e.employeeCode)).toEqual(['NV-OLD']);
  });

  it('test_demo_seed_and_clear_preserves_settings', () => {
    const chosenBackupDir = path.join(tmpRoot, 'my-chosen-backups');
    saveSettings(appDb, {
      backupDir: chosenBackupDir,
      hasCompletedBackupSetup: true,
      roundingStep: 1000,
    });

    const month = '2026-12';
    seedDemoData(appDb, month);

    // Office track populated and tagged [MẪU]
    const officeEmps = listOfficeEmployees(appDb);
    expect(officeEmps.length).toBeGreaterThanOrEqual(3);
    expect(officeEmps.every((e) => e.fullName.includes('[MẪU]'))).toBe(true);

    const leaves = listLeaveRequests(appDb, { month });
    expect(leaves.some((l) => l.status === 'approved')).toBe(true);
    expect(leaves.some((l) => l.status === 'pending')).toBe(true);

    // Outsourced track: 1 shift project + 1 hourly project
    const projects = listProjects(appDb);
    expect(projects).toHaveLength(2);
    const calcModes = projects.map((p) => getProjectRateConfig(appDb, p.id).calcMode).sort();
    expect(calcModes).toEqual(['hourly', 'shift']);
    expect(projects.every((p) => p.name.includes('[MẪU]'))).toBe(true);

    const workers = listWorkers(appDb);
    expect(workers.length).toBeGreaterThanOrEqual(4);
    expect(workers.every((w) => w.fullName.includes('[MẪU]'))).toBe(true);

    // Advances across both tracks
    const advances = listAdvances(appDb, { month });
    expect(advances.some((a) => a.scope === 'office')).toBe(true);
    expect(advances.some((a) => a.scope === 'outsourced')).toBe(true);

    // Reconciliation statuses: matched, mismatch, only_partner
    const allRecs = projects.flatMap((p) => getPartnerReconciliations(appDb, p.id, month));
    const statuses = new Set(allRecs.map((r) => r.matchStatus));
    expect(statuses.has('matched')).toBe(true);
    expect(statuses.has('mismatch')).toBe(true);
    expect(statuses.has('only_partner')).toBe(true);

    // Extra costs & period states
    expect(getProjectPeriodState(appDb, projects[0].id, month).status).toBe('draft');
    const allCosts = projects.flatMap((p) => listProjectExtraCosts(appDb, p.id, month));
    expect(allCosts.length).toBeGreaterThanOrEqual(1);

    expect(getSettings(appDb).demoDataLoaded).toBe(true);

    // Clear all business data
    clearAllBusinessData(appDb);

    const raw = appDb.getRawDb();
    for (const table of BUSINESS_TABLES) {
      const row = raw.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number };
      expect(row.cnt, `Table ${table} should be empty`).toBe(0);
    }

    // app_settings must be preserved (except demoDataLoaded reset to false)
    const afterSettings = getSettings(appDb);
    expect(afterSettings.backupDir).toBe(chosenBackupDir);
    expect(afterSettings.hasCompletedBackupSetup).toBe(true);
    expect(afterSettings.roundingStep).toBe(1000);
    expect(afterSettings.demoDataLoaded).toBe(false);
  });

  it('test_verify_and_restore_rejects_non_hr_manager_sqlite_db_and_leaves_live_intact', () => {
    saveOfficeEmployee(appDb, sampleOfficeEmployee('NV-LIVE', 'Nhân viên Đang Chạy'));
    const safetyDir = path.join(tmpRoot, 'safety-non-vb');
    fs.mkdirSync(safetyDir, { recursive: true });

    // Create a valid SQLite file lacking app_settings and user_version >= 1
    const foreignDbPath = path.join(tmpRoot, 'foreign.db');
    const foreign = new DatabaseSync(foreignDbPath);
    try {
      foreign.exec('CREATE TABLE other_table (id INTEGER PRIMARY KEY, name TEXT);');
      foreign.exec("INSERT INTO other_table (name) VALUES ('hello');");
    } finally {
      foreign.close();
    }

    const integrity = verifyBackupIntegrity(foreignDbPath);
    expect(integrity.ok).toBe(false);
    expect(integrity.error).toContain('HR Manager Community');

    const restored = restoreFromBackup(appDb, foreignDbPath, safetyDir);
    expect(restored.ok).toBe(false);
    expect(restored.errorCode).toBe('INVALID_BACKUP_FILE');
    expect(listOfficeEmployees(appDb).map((e) => e.employeeCode)).toEqual(['NV-LIVE']);

    // Also reject a DB that has app_settings but user_version === 0
    const noVersionDbPath = path.join(tmpRoot, 'no_version.db');
    const noVer = new DatabaseSync(noVersionDbPath);
    try {
      noVer.exec('CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT);');
    } finally {
      noVer.close();
    }
    expect(verifyBackupIntegrity(noVersionDbPath).ok).toBe(false);
  });

  it('test_pre_restore_safety_backup_does_not_clear_dirty_on_failure_and_rejects_case_differing_self_restore', () => {
    saveOfficeEmployee(appDb, sampleOfficeEmployee('NV-DIRTY', 'Nhân viên Dirty'));
    expect(appDb.isDirty).toBe(true);

    // Verify self-restore case-insensitivity on Windows.
    if (process.platform === 'win32') {
      const toggledCasePath =
        appDb.dbPath === appDb.dbPath.toUpperCase()
          ? appDb.dbPath.toLowerCase()
          : appDb.dbPath.toUpperCase();
      const selfRestore = restoreFromBackup(appDb, toggledCasePath, null);
      expect(selfRestore.ok).toBe(false);
      expect(selfRestore.errorCode).toBe('INVALID_BACKUP_FILE');
      expect(appDb.isDirty).toBe(true);
    }

    // Verify safety backup (skipRotation: true) does not clear dirty when swap fails:
    // Create a valid snapshot and stage a read-only/unmovable conflict or use a non-existent swap condition via rename mock.
    const backupDir = path.join(tmpRoot, 'backups-dirty');
    const safetyDir = path.join(tmpRoot, 'safety-dirty');
    fs.mkdirSync(backupDir, { recursive: true });
    fs.mkdirSync(safetyDir, { recursive: true });

    const snap = createBackup(appDb, backupDir, 30);
    expect(snap.ok).toBe(true);
    expect(appDb.isDirty).toBe(false);

    // Mutate live DB so dirty becomes true again
    saveOfficeEmployee(appDb, sampleOfficeEmployee('NV-DIRTY-2', 'Nhân viên Dirty 2'));
    expect(appDb.isDirty).toBe(true);

    // Force copyFileSync failure by mocking fs.copyFileSync once during restore
    const origCopy = fs.copyFileSync;
    fs.copyFileSync = (() => {
      throw new Error('simulated staging copy failure');
    }) as typeof fs.copyFileSync;
    try {
      const failedRestore = restoreFromBackup(appDb, snap.filePath!, safetyDir);
      expect(failedRestore.ok).toBe(false);
      expect(failedRestore.errorCode).toBe('BACKUP_FAILED');
      expect(failedRestore.safetyBackupPath).toBeTruthy();
      expect(fs.existsSync(failedRestore.safetyBackupPath!)).toBe(true);
      expect(appDb.isDirty).toBe(true);
    } finally {
      fs.copyFileSync = origCopy;
    }
  });
});
