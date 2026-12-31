import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import ExcelJS from 'exceljs';
import { countWorkingDaysInRange, formatDateVi } from '../shared/date-utils';
import { numberToVietnameseWords } from '../shared/number-to-vi-words';
import type {
  AdvanceScope,
  AppSettings,
  BackupFileInfo,
  BackupResult,
  BackupStatus,
  DashboardSummary,
  DuplicateCardStrategy,
  EmployeeStatus,
  ExportResult,
  FormulaLine,
  LeaveApprovalConflictInfo,
  LeaveConflictStrategy,
  LeaveRequest,
  LeaveStatus,
  MatchStatus,
  OfficeAttendanceCode,
  OfficeAttendanceRow,
  OfficeEmployee,
  OfficePayrollInput,
  OutsourcedAttendanceMode,
  OutsourcedDailyRow,
  OutsourcedPayrollInput,
  OutsourcedSummaryRow,
  OutsourcedWorker,
  PartnerColumnMapping,
  PartnerImportPreview,
  PartnerReconciliationRow,
  PayslipViewData,
  Project,
  ProjectExtraCost,
  ProjectRateConfig,
  ProjectStatus,
  ReconciliationResolution,
  SalaryAdvance,
  WorkerColumnMapping,
  WorkerImportPreview,
  WorkerProjectAssignment,
} from '../shared/types';
import {
  cancelAdvance,
  createAdvance,
  createBatchAdvances,
  listAdvances,
} from './db/advances-repo';
import type { AppDatabase } from './db/database';
import { clearAllBusinessData, seedDemoData } from './db/demo-seed';
import {
  applyOfficeHoliday,
  approveLeaveRequest,
  cancelLeaveRequest,
  createLeaveRequest,
  deleteOrDeactivateOfficeEmployee,
  fillOfficeAttendanceDefaults,
  getOfficeAttendanceMonth,
  getOfficeEmployee,
  getOfficePayrollSheet,
  getOrCreatePayrollPeriod,
  listAnnualLeaveBalances,
  listLeaveRequests,
  listOfficeEmployees,
  lockOfficePeriod,
  previewLeaveApproval,
  refreshOfficePeriodRates,
  rejectLeaveRequest,
  saveAnnualLeaveBalance,
  saveOfficeEmployee,
  saveOfficePayrollInput,
  unlockOfficePeriod,
  updateOfficeStandardDays,
  upsertOfficeAttendanceCells,
} from './db/office-repo';
import {
  applyPartnerImportRows,
  bulkResolveReconciliations,
  deleteProjectExtraCost,
  getDashboardSummary as getRepoDashboardSummary,
  getPartnerReconciliations,
  getProjectCostSummary,
  getProjectDailyAttendance,
  getProjectPayrollSheet,
  getProjectPeriodState,
  getProjectSummaryAttendance,
  importWorkersBatch,
  linkPartnerRowToWorker,
  listProjectExtraCosts,
  listProjectRosterForMonth,
  listProjects,
  listWorkers,
  lockProjectPeriod,
  quickCreateWorkerFromPartnerRow,
  refreshProjectPeriodRates,
  saveOutsourcedPayrollInput,
  savePartnerColumnMap,
  saveProject,
  saveProjectExtraCost,
  saveProjectRateConfig,
  saveWorker,
  switchProjectAttendanceMode,
  transferWorkerProject,
  unlockProjectPeriod,
  updateReconciliationRow,
  upsertProjectDailyAttendance,
  upsertProjectSummaryAttendance,
} from './db/outsourced-repo';
import { getSettings, saveSettings, suggestDefaultBackupDir } from './db/settings-repo';
import {
  checkBackupDirHealth,
  createBackup,
  listBackups,
  restoreFromBackup,
} from './services/backup-service';
import {
  exportAdvancesExcel,
  exportAnnualLeaveExcel,
  exportImportTemplate,
  exportOfficeAttendanceExcel,
  exportOfficePayrollExcel,
  exportPayslipsExcel,
  exportProjectAttendanceExcel,
  exportProjectPayrollExcel,
  exportReconciliationExcel,
  inspectExcelWorkbook,
  parsePartnerExcelRows,
  parseWorkerExcelRows,
} from './services/excel-service';
import { readSafeImageDataUrl } from './services/payslip-html';
import { generatePayslipsPdf, sanitizeFileNamePart } from './services/pdf-service';

function getWindowOption(getMainWindow: () => BrowserWindow | null): BrowserWindow | undefined {
  const win = getMainWindow();
  return win && !win.isDestroyed() ? win : undefined;
}

function formatMonthVi(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  return m ? `${m[2]}/${m[1]}` : month;
}

function buildBackupStatus(appDb: AppDatabase): BackupStatus {
  const settings = getSettings(appDb);
  const backupDir = settings.backupDir;
  const suggestedBackupDir = suggestDefaultBackupDir();

  if (!backupDir) {
    return {
      dbPath: appDb.dbPath,
      backupDir: null,
      suggestedBackupDir,
      isBackupDirAvailable: false,
      errorCode: null,
      errorMessage: null,
      lastBackupAt: null,
      isDirty: appDb.isDirty,
      files: [],
    };
  }

  const health = checkBackupDirHealth(backupDir);
  if (!health.ok) {
    return {
      dbPath: appDb.dbPath,
      backupDir,
      suggestedBackupDir,
      isBackupDirAvailable: false,
      errorCode: 'BACKUP_DIR_UNAVAILABLE',
      errorMessage: health.error ?? 'Thư mục sao lưu không truy cập được hoặc không có quyền ghi.',
      lastBackupAt: null,
      isDirty: appDb.isDirty,
      files: [],
    };
  }

  const files = listBackups(backupDir);
  return {
    dbPath: appDb.dbPath,
    backupDir,
    suggestedBackupDir,
    isBackupDirAvailable: true,
    errorCode: null,
    errorMessage: null,
    lastBackupAt: files[0]?.createdAt ?? null,
    isDirty: appDb.isDirty,
    files,
  };
}

function getLastBackupTimestamp(backupDir: string | null): string | null {
  if (!backupDir) return null;
  try {
    return listBackups(backupDir)[0]?.createdAt ?? null;
  } catch {
    return null;
  }
}

function listAssignmentsFromDb(
  appDb: AppDatabase,
  filter?: { projectId?: number; workerId?: number; month?: string },
): WorkerProjectAssignment[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filter?.projectId !== undefined) {
    conditions.push('wpa.project_id = ?');
    params.push(filter.projectId);
  }
  if (filter?.workerId !== undefined) {
    conditions.push('wpa.worker_id = ?');
    params.push(filter.workerId);
  }
  if (filter?.month && /^\d{4}-\d{2}$/.test(filter.month)) {
    const [y, m] = filter.month.split('-').map(Number);
    const start = `${filter.month}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const end = `${filter.month}-${String(lastDay).padStart(2, '0')}`;
    conditions.push('wpa.start_date <= ?');
    params.push(end);
    conditions.push("(wpa.end_date IS NULL OR wpa.end_date = '' OR wpa.end_date >= ?)");
    params.push(start);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = appDb
    .getRawDb()
    .prepare(
      `SELECT
         wpa.id,
         wpa.worker_id,
         ow.worker_code,
         ow.full_name AS worker_name,
         wpa.project_id,
         p.code AS project_code,
         p.name AS project_name,
         wpa.factory_card_code,
         wpa.start_date,
         wpa.end_date,
         wpa.status,
         wpa.override_rates_json,
         wpa.created_at,
         wpa.updated_at
       FROM worker_project_assignments wpa
       INNER JOIN outsourced_workers ow ON ow.id = wpa.worker_id
       INNER JOIN projects p ON p.id = wpa.project_id
       ${whereClause}
       ORDER BY wpa.start_date DESC, wpa.id DESC`,
    )
    .all(...params) as unknown as Array<{
    id: number;
    worker_id: number;
    worker_code: string;
    worker_name: string;
    project_id: number;
    project_code: string;
    project_name: string;
    factory_card_code: string;
    start_date: string;
    end_date: string | null;
    status: 'active' | 'ended';
    override_rates_json: string | null;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => {
    let overrideRates: Partial<ProjectRateConfig> | null = null;
    if (r.override_rates_json) {
      try {
        overrideRates = JSON.parse(r.override_rates_json) as Partial<ProjectRateConfig>;
      } catch {
        overrideRates = null;
      }
    }
    return {
      id: r.id,
      workerId: r.worker_id,
      workerCode: r.worker_code,
      workerName: r.worker_name,
      projectId: r.project_id,
      projectCode: r.project_code,
      projectName: r.project_name,
      factoryCardCode: r.factory_card_code,
      startDate: r.start_date,
      endDate: r.end_date,
      status: r.status,
      overrideRates,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

function saveWorkerAssignmentInDb(
  appDb: AppDatabase,
  assignment: Omit<WorkerProjectAssignment, 'id'> & { id?: number },
): WorkerProjectAssignment {
  return appDb.transaction(() => {
    const raw = appDb.getRawDb();
    const now = new Date().toISOString();
    const overrideJson =
      assignment.overrideRates && Object.keys(assignment.overrideRates).length > 0
        ? JSON.stringify(assignment.overrideRates)
        : null;

    let id: number;
    if (assignment.id !== undefined) {
      raw
        .prepare(
          `UPDATE worker_project_assignments
           SET worker_id = ?, project_id = ?, factory_card_code = ?,
               start_date = ?, end_date = ?, status = ?,
               override_rates_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          assignment.workerId,
          assignment.projectId,
          assignment.factoryCardCode.trim(),
          assignment.startDate,
          assignment.endDate ?? null,
          assignment.status,
          overrideJson,
          now,
          assignment.id,
        );
      id = assignment.id;
    } else {
      const res = raw
        .prepare(
          `INSERT INTO worker_project_assignments (
             worker_id, project_id, factory_card_code, start_date, end_date,
             status, override_rates_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          assignment.workerId,
          assignment.projectId,
          assignment.factoryCardCode.trim(),
          assignment.startDate,
          assignment.endDate ?? null,
          assignment.status,
          overrideJson,
          now,
          now,
        );
      id = Number(res.lastInsertRowid);
    }

    appDb.markDirty();
    const saved = listAssignmentsFromDb(appDb, {
      projectId: assignment.projectId,
      workerId: assignment.workerId,
    }).find((a) => a.id === id);
    if (!saved) {
      throw new Error('Không thể đọc lại phân công dự án vừa lưu.');
    }
    return saved;
  });
}

function assertValidIsoCalendarDate(dateStr: string, label: string): string {
  const trimmed = dateStr.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new Error(`${label} không hợp lệ (${dateStr}). Định dạng đúng là YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`${label} không phải ngày lịch hợp lệ (${dateStr}).`);
  }
  return trimmed;
}

function assertAdvancePeriodUnlocked(
  appDb: AppDatabase,
  scope: AdvanceScope,
  periodMonth: string,
  projectId: number | null,
  contextLabel: string,
): void {
  const raw = appDb.getRawDb();
  if (scope === 'office') {
    const p = raw
      .prepare('SELECT office_status FROM payroll_periods WHERE month = ?')
      .get(periodMonth) as { office_status: string } | undefined;
    if (p?.office_status === 'locked') {
      throw new Error(
        `Kỳ lương văn phòng tháng ${periodMonth} (${contextLabel}) đã chốt, không thể sửa phiếu tạm ứng.`,
      );
    }
    return;
  }
  if (projectId !== null) {
    const p = raw
      .prepare('SELECT status FROM project_period_states WHERE project_id = ? AND month = ?')
      .get(projectId, periodMonth) as { status: string } | undefined;
    if (p?.status === 'locked') {
      throw new Error(
        `Kỳ lương dự án tháng ${periodMonth} (${contextLabel}) đã chốt, không thể sửa phiếu tạm ứng.`,
      );
    }
  }
}

function updateOrCreateSalaryAdvance(
  appDb: AppDatabase,
  advance: Omit<SalaryAdvance, 'id'> & { id?: number },
): SalaryAdvance {
  if (advance.id === undefined) {
    return createAdvance(appDb, {
      scope: advance.scope,
      employeeId: advance.employeeId,
      workerId: advance.workerId,
      projectId: advance.projectId,
      periodMonth: advance.periodMonth,
      advanceDate: advance.advanceDate,
      amount: advance.amount,
      method: advance.method,
      note: advance.note,
    });
  }

  const advanceId = advance.id;
  return appDb.transaction(() => {
    const raw = appDb.getRawDb();
    const existing = raw
      .prepare(
        'SELECT id, scope, project_id, period_month, status FROM salary_advances WHERE id = ?',
      )
      .get(advanceId) as
      | {
          id: number;
          scope: AdvanceScope;
          project_id: number | null;
          period_month: string;
          status: string;
        }
      | undefined;

    if (!existing) {
      throw new Error(`Không tìm thấy phiếu tạm ứng #${advanceId}.`);
    }
    if (existing.status === 'cancelled') {
      throw new Error(`Phiếu tạm ứng #${advanceId} đã bị hủy, không thể chỉnh sửa.`);
    }

    assertAdvancePeriodUnlocked(
      appDb,
      existing.scope,
      existing.period_month,
      existing.project_id,
      'kỳ gốc',
    );
    assertAdvancePeriodUnlocked(
      appDb,
      advance.scope,
      advance.periodMonth,
      advance.projectId,
      'kỳ đích',
    );

    const now = new Date().toISOString();
    raw
      .prepare(
        `UPDATE salary_advances
         SET scope = ?, employee_id = ?, worker_id = ?, project_id = ?,
             period_month = ?, advance_date = ?, amount = ?, method = ?,
             status = ?, note = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        advance.scope,
        advance.scope === 'office' ? advance.employeeId : null,
        advance.scope === 'outsourced' ? advance.workerId : null,
        advance.scope === 'outsourced' ? advance.projectId : null,
        advance.periodMonth,
        advance.advanceDate,
        advance.amount,
        advance.method,
        advance.status,
        advance.note ?? '',
        now,
        advanceId,
      );
    appDb.markDirty();
    const updated = listAdvances(appDb).find((item) => item.id === advanceId);
    if (!updated) {
      throw new Error(`Không tìm thấy phiếu tạm ứng #${advanceId}.`);
    }
    return updated;
  });
}

function getEffectiveVbTotals(
  appDb: AppDatabase,
  projectId: number,
  month: string,
): Map<
  number,
  {
    dayQty: number;
    nightQty: number;
    nightShiftCount: number;
    workDaysCount: number;
    otNormal: number;
    otWeekend: number;
    otHoliday: number;
  }
> {
  const periodState = getProjectPeriodState(appDb, projectId, month);
  const result = new Map<
    number,
    {
      dayQty: number;
      nightQty: number;
      nightShiftCount: number;
      workDaysCount: number;
      otNormal: number;
      otWeekend: number;
      otHoliday: number;
    }
  >();

  if (periodState.attendanceMode === 'summary') {
    const rows = getProjectSummaryAttendance(appDb, projectId, month);
    for (const r of rows) {
      result.set(r.workerId, {
        dayQty: r.dayQty,
        nightQty: r.nightQty,
        nightShiftCount: r.nightShiftCount ?? 0,
        workDaysCount: r.workDaysCount ?? r.dayQty + r.nightQty,
        otNormal: r.otNormal,
        otWeekend: r.otWeekend,
        otHoliday: r.otHoliday,
      });
    }
    return result;
  }

  const dailyRows = getProjectDailyAttendance(appDb, projectId, month);
  for (const r of dailyRows) {
    const cur = result.get(r.workerId) ?? {
      dayQty: 0,
      nightQty: 0,
      nightShiftCount: 0,
      workDaysCount: 0,
      otNormal: 0,
      otWeekend: 0,
      otHoliday: 0,
    };
    cur.dayQty += r.dayQty;
    cur.nightQty += r.nightQty;
    if (r.shiftType === 'night' && r.nightQty > 0) cur.nightShiftCount += 1;
    if (r.shiftType !== 'off' && (r.dayQty > 0 || r.nightQty > 0)) cur.workDaysCount += 1;
    cur.otNormal += r.otNormal;
    cur.otWeekend += r.otWeekend;
    cur.otHoliday += r.otHoliday;
    result.set(r.workerId, cur);
  }
  return result;
}

function approxEq(a: number, b: number): boolean {
  return Math.abs((Number(a) || 0) - (Number(b) || 0)) < 1e-6;
}

function syncReconciliationRowsFromVb(
  appDb: AppDatabase,
  projectId: number,
  month: string,
): PartnerReconciliationRow[] {
  const state = getProjectPeriodState(appDb, projectId, month);
  if (state.status === 'locked') {
    throw new Error(`Kỳ lương dự án tháng ${month} đã chốt, không thể đồng bộ đối chiếu.`);
  }

  return appDb.transaction(() => {
    const vbMap = getEffectiveVbTotals(appDb, projectId, month);
    const existing = getPartnerReconciliations(appDb, projectId, month);
    const raw = appDb.getRawDb();
    const now = new Date().toISOString();
    const seenWorkerIds = new Set<number>();

    for (const row of existing) {
      if (row.workerId === null || row.id === undefined) continue;
      seenWorkerIds.add(row.workerId);
      const vb = vbMap.get(row.workerId) ?? {
        dayQty: 0,
        nightQty: 0,
        nightShiftCount: 0,
        workDaysCount: 0,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
      };

      const isOnlyVb = row.matchStatus === 'only_vb';
      let matchStatus: MatchStatus = row.matchStatus;
      if (!isOnlyVb) {
        const matched =
          approxEq(row.partnerDayQty, vb.dayQty) &&
          approxEq(row.partnerNightQty, vb.nightQty) &&
          approxEq(row.partnerOtNormal, vb.otNormal) &&
          approxEq(row.partnerOtWeekend, vb.otWeekend) &&
          approxEq(row.partnerOtHoliday, vb.otHoliday);
        matchStatus = matched ? 'matched' : 'mismatch';
      }

      const resolution: ReconciliationResolution = row.resolution;
      const finalDayQty =
        resolution === 'use_vb' ? vb.dayQty : resolution === 'use_partner' ? row.partnerDayQty : row.finalDayQty;
      const finalNightQty =
        resolution === 'use_vb' ? vb.nightQty : resolution === 'use_partner' ? row.partnerNightQty : row.finalNightQty;
      const finalNightShiftCount =
        resolution === 'use_vb'
          ? vb.nightShiftCount
          : resolution === 'use_partner'
            ? (row.partnerNightShiftCount ?? vb.nightShiftCount)
            : row.finalNightShiftCount;
      const finalWorkDaysCount =
        resolution === 'use_vb'
          ? vb.workDaysCount
          : resolution === 'use_partner'
            ? (row.partnerWorkDaysCount ?? vb.workDaysCount)
            : row.finalWorkDaysCount;
      const finalOtNormal =
        resolution === 'use_vb' ? vb.otNormal : resolution === 'use_partner' ? row.partnerOtNormal : row.finalOtNormal;
      const finalOtWeekend =
        resolution === 'use_vb' ? vb.otWeekend : resolution === 'use_partner' ? row.partnerOtWeekend : row.finalOtWeekend;
      const finalOtHoliday =
        resolution === 'use_vb' ? vb.otHoliday : resolution === 'use_partner' ? row.partnerOtHoliday : row.finalOtHoliday;

      raw
        .prepare(
          `UPDATE partner_reconciliations SET
             vb_day_qty = ?, vb_night_qty = ?, vb_night_shift_count = ?, vb_work_days_count = ?,
             vb_ot_normal = ?, vb_ot_weekend = ?, vb_ot_holiday = ?,
             match_status = ?,
             final_day_qty = ?, final_night_qty = ?, final_night_shift_count = ?, final_work_days_count = ?,
             final_ot_normal = ?, final_ot_weekend = ?, final_ot_holiday = ?,
             updated_at = ?
           WHERE id = ?`,
        )
        .run(
          vb.dayQty,
          vb.nightQty,
          vb.nightShiftCount,
          vb.workDaysCount,
          vb.otNormal,
          vb.otWeekend,
          vb.otHoliday,
          matchStatus,
          finalDayQty,
          finalNightQty,
          finalNightShiftCount,
          finalWorkDaysCount,
          finalOtNormal,
          finalOtWeekend,
          finalOtHoliday,
          now,
          row.id,
        );
    }

    const roster = listProjectRosterForMonth(appDb, projectId, month);
    const rosterByWorker = new Map<number, WorkerProjectAssignment>();
    for (const a of roster) {
      if (!rosterByWorker.has(a.workerId)) {
        rosterByWorker.set(a.workerId, a);
      }
    }

    for (const [workerId, vb] of vbMap.entries()) {
      if (seenWorkerIds.has(workerId)) continue;
      const assign = rosterByWorker.get(workerId);
      const cardCode = assign?.factoryCardCode ?? '';
      const partnerName = assign?.workerName ?? '';
      const matchKey = `VB:${workerId}`;
      raw
        .prepare(
          `INSERT INTO partner_reconciliations (
             project_id, month, match_key, worker_id, factory_card_code, partner_name,
             partner_day_qty, partner_night_qty, partner_night_shift_count, partner_work_days_count,
             partner_ot_normal, partner_ot_weekend, partner_ot_holiday,
             vb_day_qty, vb_night_qty, vb_night_shift_count, vb_work_days_count,
             vb_ot_normal, vb_ot_weekend, vb_ot_holiday,
             match_status, resolution,
             final_day_qty, final_night_qty, final_night_shift_count, final_work_days_count,
             final_ot_normal, final_ot_weekend, final_ot_holiday,
             needs_name_confirm, note, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, 'only_vb', 'use_vb', ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?)`,
        )
        .run(
          projectId,
          month,
          matchKey,
          workerId,
          cardCode,
          partnerName,
          vb.dayQty,
          vb.nightQty,
          vb.nightShiftCount,
          vb.workDaysCount,
          vb.otNormal,
          vb.otWeekend,
          vb.otHoliday,
          vb.dayQty,
          vb.nightQty,
          vb.nightShiftCount,
          vb.workDaysCount,
          vb.otNormal,
          vb.otWeekend,
          vb.otHoliday,
          now,
          now,
        );
    }

    appDb.markDirty();
    return getPartnerReconciliations(appDb, projectId, month);
  });
}

function buildPayslipViewsInternal(
  appDb: AppDatabase,
  params: { scope: AdvanceScope; month: string; projectId?: number; ids: number[] },
): PayslipViewData[] {
  const settings = getSettings(appDb);
  const exportedAt = formatDateVi(new Date().toISOString().slice(0, 10));
  const idSet = new Set(params.ids);

  if (params.scope === 'office') {
    const year = Number(params.month.slice(0, 4));
    const leaveMap = new Map(
      listAnnualLeaveBalances(appDb, year).map((b) => [b.employeeId, b.remainingDays]),
    );
    const rows = getOfficePayrollSheet(appDb, params.month).filter(
      (r) => idSet.size === 0 || idSet.has(r.employee.id),
    );
    return rows.map((r) => {
      const incomeLines: FormulaLine[] = r.result.explanations.filter(
        (l) => l.category === 'income' && l.amount > 0,
      );
      const deductionLines: FormulaLine[] = r.result.explanations.filter(
        (l) => l.category === 'deduction' && l.amount > 0,
      );
      const remainingLeave = leaveMap.get(r.employee.id) ?? 0;
      const otTotal = r.result.otNormal + r.result.otWeekend + r.result.otHoliday;
      return {
        scope: 'office',
        month: params.month,
        company: settings.company,
        personCode: r.employee.employeeCode,
        fullName: r.employee.fullName,
        departmentOrProject: r.employee.department || 'Văn phòng nội bộ',
        position: r.employee.position,
        bankAccount: r.employee.bankAccount,
        bankName: r.employee.bankName,
        attendanceLines: [
          { label: 'Công chuẩn', value: `${r.result.standardDays}` },
          { label: 'Công đi làm', value: `${r.result.workDays}` },
          { label: 'Phép năm hưởng lương', value: `${r.result.leaveDays}` },
          { label: 'Nghỉ lễ / chế độ', value: `${r.result.holidayDays}` },
          { label: 'Nghỉ không lương', value: `${r.result.unpaidDays}` },
          { label: 'Giờ OT', value: `${otTotal}` },
          { label: 'Phép năm còn lại', value: `${remainingLeave}` },
        ],
        incomeLines,
        deductionLines,
        grossPay: r.result.grossPay,
        totalDeductions: r.result.totalDeductions,
        netPay: r.result.netPay,
        netPayWords: numberToVietnameseWords(r.result.netPay),
        exportedAt,
      };
    });
  }

  if (params.projectId === undefined) {
    throw new Error('Vui lòng chọn dự án để tạo phiếu lương lao động cung ứng.');
  }
  const project = listProjects(appDb).find((p) => p.id === params.projectId);
  if (!project) {
    throw new Error(`Không tìm thấy dự án #${params.projectId}.`);
  }
  const rows = getProjectPayrollSheet(appDb, params.projectId, params.month).filter(
    (r) => idSet.size === 0 || idSet.has(r.worker.id),
  );
  return rows.map((r) => {
    const unitLabel = r.result.calcMode === 'hourly' ? 'giờ' : 'ca';
    return {
      scope: 'outsourced',
      month: params.month,
      company: settings.company,
      personCode: r.worker.workerCode,
      factoryCardCode: r.assignment.factoryCardCode,
      fullName: r.worker.fullName,
      departmentOrProject: `${project.name} (${project.code})`,
      bankAccount: r.worker.bankAccount,
      bankName: r.worker.bankName,
      attendanceLines: [
        { label: `Công/giờ ngày (${unitLabel})`, value: `${r.result.dayQty}` },
        { label: `Công/giờ đêm (${unitLabel})`, value: `${r.result.nightQty}` },
        { label: 'OT thường (150%)', value: `${r.result.otNormal} giờ` },
        { label: 'OT đêm/CN (200%)', value: `${r.result.otWeekend} giờ` },
        { label: 'OT lễ (300%)', value: `${r.result.otHoliday} giờ` },
        { label: 'Ngày tính chuyên cần', value: `${r.result.workDaysCount} ngày` },
      ],
      incomeLines: r.result.explanations.filter((l) => l.category === 'income' && l.amount > 0),
      deductionLines: r.result.explanations.filter((l) => l.category === 'deduction' && l.amount > 0),
      grossPay: r.result.grossPay,
      totalDeductions: r.result.totalDeductions,
      netPay: r.result.netPay,
      netPayWords: numberToVietnameseWords(r.result.netPay),
      exportedAt,
    };
  });
}

function getScopeFileTag(appDb: AppDatabase, scope: AdvanceScope, projectId?: number): string {
  if (scope === 'office') return 'VanPhong';
  const project = projectId ? listProjects(appDb).find((p) => p.id === projectId) : undefined;
  return project ? sanitizeFileNamePart(project.code) : 'CungUng';
}

const VALID_OFFICE_CODES = new Set<string>(['X', 'N', 'P', 'P/2', 'L', 'CD', 'KL', 'M']);

function extractCellString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('result' in value && value.result !== undefined && value.result !== null) {
      return String(value.result).trim();
    }
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((rt) => rt.text).join('').trim();
    }
    return '';
  }
  return String(value).trim();
}

function parseNumOrZero(value: ExcelJS.CellValue): number {
  const raw = extractCellString(value).replace(/\s+/g, '').replace(',', '.');
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function findHeaderRowIndex(ws: ExcelJS.Worksheet, keyword: string): number {
  const limit = Math.min(ws.rowCount, 12);
  for (let r = 1; r <= limit; r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= Math.min(row.cellCount, 10); c++) {
      const txt = extractCellString(row.getCell(c).value).toLowerCase();
      if (txt.includes(keyword)) return r;
    }
  }
  return 1;
}

export function registerIpcHandlers(
  appDb: AppDatabase,
  getMainWindow: () => BrowserWindow | null,
): void {
  /* ==================== SETTINGS & SYSTEM ==================== */

  ipcMain.handle('hr:getSettings', (): AppSettings => getSettings(appDb));

  ipcMain.handle('hr:updateSettings', (_e, patch: Partial<AppSettings>): AppSettings => {
    if (patch.backupDir && patch.hasCompletedBackupSetup) {
      try {
        fs.mkdirSync(patch.backupDir, { recursive: true });
      } catch {
        // Leave folder creation failure to be surfaced cleanly by backup status banner
      }
    }
    return saveSettings(appDb, patch);
  });

  ipcMain.handle('hr:selectLogoFile', async (): Promise<string | null> => {
    const win = getWindowOption(getMainWindow);
    const options: Electron.OpenDialogOptions = {
      title: 'Chọn file logo công ty',
      properties: ['openFile'],
      filters: [{ name: 'Ảnh logo', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    };
    const res = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('hr:readLogoDataUrl', (_e, filePath: unknown): string | null =>
    readSafeImageDataUrl(filePath),
  );

  ipcMain.handle(
    'hr:openExportDir',
    async (_e, targetPath: unknown): Promise<{ ok: boolean; message?: string }> => {
      if (typeof targetPath !== 'string') {
        return { ok: false, message: 'Đường dẫn thư mục không hợp lệ.' };
      }
      const trimmed = targetPath.trim();
      if (!trimmed) {
        return { ok: false, message: 'Không có đường dẫn thư mục để mở.' };
      }
      if (/^[\\/]{2}/.test(trimmed) || /^file:/i.test(trimmed)) {
        return { ok: false, message: 'Không cho phép mở đường dẫn mạng (UNC) hoặc URL.' };
      }
      if (!path.isAbsolute(trimmed)) {
        return { ok: false, message: 'Đường dẫn thư mục phải là đường dẫn tuyệt đối.' };
      }
      try {
        const resolved = path.resolve(trimmed);
        if (!fs.existsSync(resolved)) {
          return { ok: false, message: 'Đường dẫn kết quả không còn tồn tại.' };
        }
        const stat = fs.statSync(resolved);
        const dir = stat.isDirectory() ? resolved : path.dirname(resolved);
        const err = await shell.openPath(dir);
        if (err) return { ok: false, message: err };
        return { ok: true };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      }
    },
  );

  ipcMain.handle('hr:loadDemoData', (): { ok: boolean; message: string } => {
    seedDemoData(appDb);
    return { ok: true, message: 'Đã nạp dữ liệu mẫu thành công.' };
  });

  ipcMain.handle('hr:clearDemoData', (): { ok: boolean; message: string } => {
    clearAllBusinessData(appDb);
    return { ok: true, message: 'Đã xóa sạch dữ liệu nghiệp vụ và dữ liệu mẫu.' };
  });

  ipcMain.handle('hr:getDashboardSummary', (_e, month: string): DashboardSummary => {
    const summary = getRepoDashboardSummary(appDb, month);
    const settings = getSettings(appDb);
    return {
      ...summary,
      lastBackupAt: getLastBackupTimestamp(settings.backupDir),
    };
  });

  /* ==================== BACKUPS ==================== */

  ipcMain.handle('hr:getBackupStatus', (): BackupStatus => buildBackupStatus(appDb));

  ipcMain.handle(
    'hr:selectBackupDir',
    async (): Promise<{ ok: boolean; dir: string | null; status: BackupStatus }> => {
      const settings = getSettings(appDb);
      const win = getWindowOption(getMainWindow);
      const options: Electron.OpenDialogOptions = {
        title: 'Chọn thư mục sao lưu dữ liệu HR Manager',
        defaultPath: settings.backupDir ?? suggestDefaultBackupDir(),
        properties: ['openDirectory', 'createDirectory'],
      };
      const res = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);

      if (res.canceled || res.filePaths.length === 0) {
        return { ok: false, dir: null, status: buildBackupStatus(appDb) };
      }

      const selectedDir = res.filePaths[0];
      saveSettings(appDb, { backupDir: selectedDir, hasCompletedBackupSetup: true });
      const status = buildBackupStatus(appDb);
      return { ok: status.isBackupDirAvailable, dir: selectedDir, status };
    },
  );

  ipcMain.handle('hr:createBackupNow', (): BackupResult => {
    const settings = getSettings(appDb);
    if (!settings.backupDir) {
      return {
        ok: false,
        errorCode: 'BACKUP_DIR_UNAVAILABLE',
        message: 'Chưa thiết lập thư mục sao lưu. Vui lòng chọn thư mục trước.',
      };
    }
    return createBackup(appDb, settings.backupDir, settings.maxBackups);
  });

  ipcMain.handle('hr:listBackups', (): BackupFileInfo[] => {
    const settings = getSettings(appDb);
    if (!settings.backupDir) return [];
    return listBackups(settings.backupDir);
  });

  ipcMain.handle('hr:restoreBackup', (_e, filePath: string): BackupResult => {
    const settings = getSettings(appDb);
    let safetyDir: string | null = settings.backupDir;
    if (!safetyDir) {
      safetyDir = path.join(path.dirname(appDb.dbPath), 'safety_backups');
      fs.mkdirSync(safetyDir, { recursive: true });
    }
    const res = restoreFromBackup(appDb, filePath, safetyDir);
    return {
      ok: res.ok,
      filePath: res.safetyBackupPath,
      errorCode: res.errorCode,
      dir: res.dir,
      message: res.message ?? (res.ok ? 'Khôi phục dữ liệu thành công.' : 'Khôi phục thất bại.'),
    };
  });

  ipcMain.handle('hr:pickAndRestoreBackup', async (): Promise<BackupResult> => {
    const settings = getSettings(appDb);
    const win = getWindowOption(getMainWindow);
    const options: Electron.OpenDialogOptions = {
      title: 'Chọn file sao lưu SQLite (.db) để khôi phục',
      defaultPath: settings.backupDir ?? suggestDefaultBackupDir(),
      properties: ['openFile'],
      filters: [{ name: 'SQLite Backup (.db)', extensions: ['db'] }],
    };
    const res = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (res.canceled || res.filePaths.length === 0) {
      return { ok: false, message: 'Đã hủy chọn file khôi phục.' };
    }

    let safetyDir: string | null = settings.backupDir;
    if (!safetyDir) {
      safetyDir = path.join(path.dirname(appDb.dbPath), 'safety_backups');
      fs.mkdirSync(safetyDir, { recursive: true });
    }
    const restored = restoreFromBackup(appDb, res.filePaths[0], safetyDir);
    return {
      ok: restored.ok,
      filePath: restored.safetyBackupPath,
      errorCode: restored.errorCode,
      dir: restored.dir,
      message:
        restored.message ??
        (restored.ok ? 'Khôi phục dữ liệu thành công.' : 'Khôi phục thất bại.'),
    };
  });

  ipcMain.handle('hr:openBackupDir', async (): Promise<{ ok: boolean; message?: string }> => {
    const settings = getSettings(appDb);
    if (!settings.backupDir) {
      return { ok: false, message: 'Chưa thiết lập thư mục sao lưu.' };
    }
    const err = await shell.openPath(settings.backupDir);
    if (err) return { ok: false, message: err };
    return { ok: true };
  });

  /* ==================== PERIODS ==================== */

  ipcMain.handle('hr:getPeriod', (_e, month: string) => getOrCreatePayrollPeriod(appDb, month));

  ipcMain.handle('hr:updateOfficeStandardDays', (_e, month: string, days: number) =>
    updateOfficeStandardDays(appDb, month, days),
  );

  ipcMain.handle('hr:lockOfficePeriod', (_e, month: string) => lockOfficePeriod(appDb, month));

  ipcMain.handle('hr:unlockOfficePeriod', (_e, month: string, refreshRates?: boolean) => {
    const period = unlockOfficePeriod(appDb, month);
    return refreshRates ? refreshOfficePeriodRates(appDb, month) : period;
  });

  ipcMain.handle('hr:refreshOfficePeriodRates', (_e, month: string) =>
    refreshOfficePeriodRates(appDb, month),
  );

  /* ==================== OFFICE EMPLOYEES ==================== */

  ipcMain.handle(
    'hr:listOfficeEmployees',
    (_e, filter?: { status?: EmployeeStatus | 'all'; department?: string; search?: string }) =>
      listOfficeEmployees(appDb, filter),
  );

  ipcMain.handle('hr:getOfficeEmployee', (_e, id: number) => getOfficeEmployee(appDb, id));

  ipcMain.handle(
    'hr:saveOfficeEmployee',
    (_e, employee: Omit<OfficeEmployee, 'id'> & { id?: number }) =>
      saveOfficeEmployee(appDb, employee),
  );

  ipcMain.handle('hr:deleteOfficeEmployee', (_e, id: number) => {
    const res = deleteOrDeactivateOfficeEmployee(appDb, id);
    return { ok: res.ok };
  });

  /* ==================== OFFICE ATTENDANCE ==================== */

  ipcMain.handle('hr:getOfficeAttendance', (_e, month: string) =>
    getOfficeAttendanceMonth(appDb, month),
  );

  ipcMain.handle('hr:saveOfficeAttendanceCells', (_e, rows: OfficeAttendanceRow[]) => {
    if (rows.length === 0) return { ok: true };
    const byMonth = new Map<string, OfficeAttendanceRow[]>();
    for (const r of rows) {
      const m = r.workDate.slice(0, 7);
      const list = byMonth.get(m) ?? [];
      list.push(r);
      byMonth.set(m, list);
    }
    for (const [m, cells] of byMonth.entries()) {
      upsertOfficeAttendanceCells(appDb, m, cells);
    }
    return { ok: true };
  });

  ipcMain.handle(
    'hr:fillOfficeAttendanceSchedule',
    (_e, month: string, _code: OfficeAttendanceCode) => {
      return fillOfficeAttendanceDefaults(appDb, month, getSettings(appDb).workSchedule);
    },
  );

  ipcMain.handle('hr:applyOfficeHoliday', (_e, month: string, workDate: string) =>
    applyOfficeHoliday(appDb, month, workDate),
  );

  /* ==================== ANNUAL LEAVE ==================== */

  ipcMain.handle('hr:listAnnualLeaveBalances', (_e, year: number) =>
    listAnnualLeaveBalances(appDb, year),
  );

  ipcMain.handle(
    'hr:saveAnnualLeaveBalance',
    (
      _e,
      balance: {
        employeeId: number;
        year: number;
        carryOverDays: number;
        annualQuotaDays: number;
        adjustmentDays: number;
        adjustmentNote: string;
      },
    ) => saveAnnualLeaveBalance(appDb, balance),
  );

  ipcMain.handle(
    'hr:listLeaveRequests',
    (_e, filter?: { year?: number; month?: string; status?: LeaveStatus | 'all'; employeeId?: number }) =>
      listLeaveRequests(appDb, filter),
  );

  ipcMain.handle(
    'hr:saveLeaveRequest',
    (_e, req: Omit<LeaveRequest, 'id' | 'status'> & { id?: number }) => {
      if (req.id !== undefined) {
        const raw = appDb.getRawDb();
        const existing = raw
          .prepare('SELECT status FROM leave_requests WHERE id = ?')
          .get(req.id) as { status: string } | undefined;
        if (!existing) throw new Error(`Không tìm thấy đơn nghỉ phép #${req.id}.`);
        if (existing.status !== 'pending') {
          throw new Error('Chỉ có thể chỉnh sửa đơn nghỉ phép ở trạng thái chờ duyệt.');
        }
        const schedule = getSettings(appDb).workSchedule;
        const workingDates = countWorkingDaysInRange(req.startDate, req.endDate, schedule);
        if (workingDates.length === 0) {
          throw new Error('Khoảng ngày nghỉ đã chọn không có ngày làm việc nào theo lịch hiện tại.');
        }
        const totalDays =
          req.session === 'full' ? workingDates.length : workingDates.length * 0.5;
        const now = new Date().toISOString();
        raw
          .prepare(
            `UPDATE leave_requests
             SET employee_id = ?, leave_type = ?, other_regime_paid = ?,
                 start_date = ?, end_date = ?, session = ?, total_days = ?, reason = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            req.employeeId,
            req.leaveType,
            req.otherRegimePaid ? 1 : 0,
            req.startDate,
            req.endDate,
            req.session,
            totalDays,
            req.reason ?? '',
            now,
            req.id,
          );
        appDb.markDirty();
        const updated = listLeaveRequests(appDb).find((l) => l.id === req.id);
        if (!updated) throw new Error('Không thể đọc lại đơn nghỉ phép vừa sửa.');
        return updated;
      }
      return createLeaveRequest(appDb, {
        employeeId: req.employeeId,
        leaveType: req.leaveType,
        otherRegimePaid: req.otherRegimePaid,
        startDate: req.startDate,
        endDate: req.endDate,
        session: req.session,
        reason: req.reason,
      });
    },
  );

  ipcMain.handle('hr:previewApproveLeave', (_e, id: number): LeaveApprovalConflictInfo => {
    const preview = previewLeaveApproval(appDb, id);
    return {
      workingDates: preview.workingDates,
      conflictDates: preview.conflictDates,
      projectedRemainingDays: preview.remainingAfter,
      exceedsQuota: preview.willOverdraft,
    };
  });

  ipcMain.handle(
    'hr:approveLeaveRequest',
    (_e, id: number, conflictStrategy?: LeaveConflictStrategy) =>
      approveLeaveRequest(appDb, id, conflictStrategy ?? 'overwrite', true),
  );

  ipcMain.handle('hr:rejectLeaveRequest', (_e, id: number) => rejectLeaveRequest(appDb, id));

  ipcMain.handle('hr:cancelLeaveRequest', (_e, id: number) => cancelLeaveRequest(appDb, id));

  /* ==================== OFFICE PAYROLL ==================== */

  ipcMain.handle('hr:getOfficePayroll', (_e, month: string) =>
    getOfficePayrollSheet(appDb, month),
  );

  ipcMain.handle('hr:saveOfficePayrollInput', (_e, input: OfficePayrollInput) =>
    saveOfficePayrollInput(appDb, input),
  );

  /* ==================== PROJECTS & RATES ==================== */

  ipcMain.handle(
    'hr:listProjects',
    (_e, filter?: { status?: ProjectStatus | 'all'; search?: string }) =>
      listProjects(appDb, filter),
  );

  ipcMain.handle('hr:getProject', (_e, id: number) =>
    listProjects(appDb).find((p) => p.id === id) ?? null,
  );

  ipcMain.handle('hr:saveProject', (_e, project: Omit<Project, 'id'> & { id?: number }) =>
    saveProject(appDb, project),
  );

  ipcMain.handle('hr:saveProjectRates', (_e, config: ProjectRateConfig) =>
    saveProjectRateConfig(appDb, config),
  );

  ipcMain.handle('hr:getProjectPeriodState', (_e, projectId: number, month: string) =>
    getProjectPeriodState(appDb, projectId, month),
  );

  ipcMain.handle(
    'hr:setProjectAttendanceMode',
    (_e, projectId: number, month: string, mode: OutsourcedAttendanceMode, copyFromDaily?: boolean) =>
      switchProjectAttendanceMode(appDb, projectId, month, mode, copyFromDaily ?? false),
  );

  ipcMain.handle('hr:lockProjectPeriod', (_e, projectId: number, month: string) =>
    lockProjectPeriod(appDb, projectId, month),
  );

  ipcMain.handle(
    'hr:unlockProjectPeriod',
    (_e, projectId: number, month: string, refreshRates?: boolean) => {
      const state = unlockProjectPeriod(appDb, projectId, month);
      return refreshRates ? refreshProjectPeriodRates(appDb, projectId, month) : state;
    },
  );

  ipcMain.handle('hr:refreshProjectPeriodRates', (_e, projectId: number, month: string) =>
    refreshProjectPeriodRates(appDb, projectId, month),
  );

  /* ==================== OUTSOURCED WORKERS & ASSIGNMENTS ==================== */

  ipcMain.handle(
    'hr:listOutsourcedWorkers',
    (_e, filter?: { projectId?: number; status?: EmployeeStatus | 'all'; search?: string }) =>
      listWorkers(appDb, filter),
  );

  ipcMain.handle(
    'hr:saveOutsourcedWorker',
    (_e, worker: Omit<OutsourcedWorker, 'id'> & { id?: number }) => {
      const initial = worker.currentAssignment
        ? {
            projectId: worker.currentAssignment.projectId,
            factoryCardCode: worker.currentAssignment.factoryCardCode,
            startDate: worker.currentAssignment.startDate,
            endDate: worker.currentAssignment.endDate,
            overrideRates: worker.currentAssignment.overrideRates,
          }
        : undefined;
      return saveWorker(
        appDb,
        {
          id: worker.id,
          workerCode: worker.workerCode,
          fullName: worker.fullName,
          phone: worker.phone,
          citizenId: worker.citizenId,
          bankAccount: worker.bankAccount,
          bankName: worker.bankName,
          status: worker.status,
          note: worker.note,
        },
        worker.id === undefined ? initial : undefined,
      );
    },
  );

  ipcMain.handle(
    'hr:listWorkerAssignments',
    (_e, filter?: { projectId?: number; workerId?: number; month?: string }) =>
      listAssignmentsFromDb(appDb, filter),
  );

  ipcMain.handle(
    'hr:saveWorkerAssignment',
    (_e, assignment: Omit<WorkerProjectAssignment, 'id'> & { id?: number }) =>
      saveWorkerAssignmentInDb(appDb, assignment),
  );

  ipcMain.handle(
    'hr:transferWorker',
    (
      _e,
      params: {
        workerId: number;
        fromAssignmentId: number;
        endDate: string;
        toProjectId: number;
        factoryCardCode: string;
        startDate: string;
        overrideRates?: Partial<ProjectRateConfig> | null;
      },
    ) => {
      return appDb.transaction(() => {
        const raw = appDb.getRawDb();
        const fromRow = raw
          .prepare(
            'SELECT project_id, worker_id, start_date FROM worker_project_assignments WHERE id = ? AND worker_id = ?',
          )
          .get(params.fromAssignmentId, params.workerId) as
          | { project_id: number; worker_id: number; start_date: string }
          | undefined;
        if (!fromRow) {
          throw new Error(
            `Không tìm thấy phân công cũ #${params.fromAssignmentId} của công nhân #${params.workerId}.`,
          );
        }

        const trimmedEndDate = params.endDate ? params.endDate.trim() : '';
        if (trimmedEndDate) {
          const validEndDate = assertValidIsoCalendarDate(
            trimmedEndDate,
            'Ngày kết thúc phân công cũ',
          );
          if (validEndDate < fromRow.start_date) {
            throw new Error(
              `Ngày kết thúc phân công cũ (${validEndDate}) không được sớm hơn ngày bắt đầu (${fromRow.start_date}).`,
            );
          }
        }

        const created = transferWorkerProject(appDb, {
          workerId: params.workerId,
          fromProjectId: fromRow.project_id,
          toProjectId: params.toProjectId,
          newFactoryCardCode: params.factoryCardCode,
          transferDate: params.startDate,
          overrideRatesJson:
            params.overrideRates && Object.keys(params.overrideRates).length > 0
              ? JSON.stringify(params.overrideRates)
              : null,
        });

        if (trimmedEndDate) {
          const now = new Date().toISOString();
          raw
            .prepare(
              'UPDATE worker_project_assignments SET end_date = ?, updated_at = ? WHERE id = ? AND worker_id = ?',
            )
            .run(trimmedEndDate, now, params.fromAssignmentId, params.workerId);
          appDb.markDirty();
        }

        return created;
      });
    },
  );

  /* ==================== OUTSOURCED ATTENDANCE ==================== */

  ipcMain.handle('hr:getOutsourcedDaily', (_e, projectId: number, month: string) =>
    getProjectDailyAttendance(appDb, projectId, month),
  );

  ipcMain.handle('hr:saveOutsourcedDaily', (_e, rows: OutsourcedDailyRow[]) => {
    if (rows.length === 0) return { ok: true };
    const grouped = new Map<string, { projectId: number; month: string; rows: OutsourcedDailyRow[] }>();
    for (const r of rows) {
      const month = r.workDate.slice(0, 7);
      const key = `${r.projectId}:${month}`;
      const bucket = grouped.get(key) ?? { projectId: r.projectId, month, rows: [] };
      bucket.rows.push(r);
      grouped.set(key, bucket);
    }
    for (const bucket of grouped.values()) {
      upsertProjectDailyAttendance(appDb, bucket.projectId, bucket.month, bucket.rows);
    }
    return { ok: true };
  });

  ipcMain.handle('hr:getOutsourcedSummary', (_e, projectId: number, month: string) =>
    getProjectSummaryAttendance(appDb, projectId, month),
  );

  ipcMain.handle('hr:saveOutsourcedSummary', (_e, rows: OutsourcedSummaryRow[]) => {
    if (rows.length === 0) return { ok: true };
    const grouped = new Map<string, { projectId: number; month: string; rows: OutsourcedSummaryRow[] }>();
    for (const r of rows) {
      const key = `${r.projectId}:${r.month}`;
      const bucket = grouped.get(key) ?? { projectId: r.projectId, month: r.month, rows: [] };
      bucket.rows.push(r);
      grouped.set(key, bucket);
    }
    for (const bucket of grouped.values()) {
      upsertProjectSummaryAttendance(appDb, bucket.projectId, bucket.month, bucket.rows);
    }
    return { ok: true };
  });

  /* ==================== PARTNER RECONCILIATION ==================== */

  ipcMain.handle('hr:getReconciliations', (_e, projectId: number, month: string) =>
    getPartnerReconciliations(appDb, projectId, month),
  );

  ipcMain.handle(
    'hr:previewPartnerExcelImport',
    async (
      _e,
      projectId: number,
      _month: string,
      filePath?: string,
      mappingOverride?: Partial<PartnerColumnMapping>,
    ): Promise<PartnerImportPreview | null> => {
      let targetPath = filePath;
      if (!targetPath) {
        const win = getWindowOption(getMainWindow);
        const options: Electron.OpenDialogOptions = {
          title: 'Chọn file Excel bảng công đối tác',
          properties: ['openFile'],
          filters: [{ name: 'Excel', extensions: ['xlsx', 'xls'] }],
        };
        const res = win
          ? await dialog.showOpenDialog(win, options)
          : await dialog.showOpenDialog(options);
        if (res.canceled || res.filePaths.length === 0) return null;
        targetPath = res.filePaths[0];
      }

      const project = listProjects(appDb).find((p) => p.id === projectId);
      let savedMapping: PartnerColumnMapping | null = null;
      if (project?.partnerColumnMapJson) {
        try {
          savedMapping = JSON.parse(project.partnerColumnMapJson) as PartnerColumnMapping;
        } catch {
          savedMapping = null;
        }
      }

      const inspection = await inspectExcelWorkbook(
        targetPath,
        mappingOverride?.sheetName ?? savedMapping?.sheetName,
      );
      if (!inspection.selectedSheet) {
        return {
          filePath: targetPath,
          sheets: inspection.sheets,
          selectedSheet: '',
          headers: [],
          suggestedMapping: {
            sheetName: '',
            headerRow: 1,
            factoryCardCodeCol: null,
            fullNameCol: null,
            dayQtyCol: null,
            nightQtyCol: null,
            nightShiftCountCol: null,
            workDaysCountCol: null,
            otNormalCol: null,
            otWeekendCol: null,
            otHolidayCol: null,
          },
          rows: [],
          duplicateGroups: [],
          warnings: ['File Excel không có sheet hợp lệ.'],
        };
      }

      const headerRow = mappingOverride?.headerRow ?? savedMapping?.headerRow ?? 1;
      const baseMapping: PartnerColumnMapping = {
        sheetName: mappingOverride?.sheetName ?? savedMapping?.sheetName ?? inspection.selectedSheet,
        headerRow,
        factoryCardCodeCol: mappingOverride?.factoryCardCodeCol ?? savedMapping?.factoryCardCodeCol ?? null,
        fullNameCol: mappingOverride?.fullNameCol ?? savedMapping?.fullNameCol ?? null,
        dayQtyCol: mappingOverride?.dayQtyCol ?? savedMapping?.dayQtyCol ?? null,
        nightQtyCol: mappingOverride?.nightQtyCol ?? savedMapping?.nightQtyCol ?? null,
        nightShiftCountCol: mappingOverride?.nightShiftCountCol ?? savedMapping?.nightShiftCountCol ?? null,
        workDaysCountCol: mappingOverride?.workDaysCountCol ?? savedMapping?.workDaysCountCol ?? null,
        otNormalCol: mappingOverride?.otNormalCol ?? savedMapping?.otNormalCol ?? null,
        otWeekendCol: mappingOverride?.otWeekendCol ?? savedMapping?.otWeekendCol ?? null,
        otHolidayCol: mappingOverride?.otHolidayCol ?? savedMapping?.otHolidayCol ?? null,
      };

      const firstPass = await parsePartnerExcelRows(targetPath, baseMapping);
      const hasAnyCol = Boolean(
        baseMapping.factoryCardCodeCol ||
          baseMapping.fullNameCol ||
          baseMapping.dayQtyCol ||
          baseMapping.nightQtyCol,
      );
      if (hasAnyCol) {
        return firstPass;
      }
      return parsePartnerExcelRows(targetPath, firstPass.suggestedMapping);
    },
  );

  ipcMain.handle(
    'hr:applyPartnerExcelImport',
    async (
      _e,
      params: {
        projectId: number;
        month: string;
        filePath: string;
        mapping: PartnerColumnMapping;
        duplicateStrategy: DuplicateCardStrategy;
      },
    ) => {
      const parsed = await parsePartnerExcelRows(params.filePath, params.mapping);
      savePartnerColumnMap(appDb, params.projectId, params.mapping);
      return applyPartnerImportRows(
        appDb,
        params.projectId,
        params.month,
        parsed.rows,
        params.duplicateStrategy,
      );
    },
  );

  ipcMain.handle('hr:saveReconciliationRow', (_e, row: PartnerReconciliationRow) =>
    updateReconciliationRow(appDb, row),
  );

  ipcMain.handle(
    'hr:bulkResolveReconciliations',
    (_e, projectId: number, month: string, resolution: Exclude<ReconciliationResolution, 'manual'>) =>
      bulkResolveReconciliations(appDb, projectId, month, resolution),
  );

  ipcMain.handle('hr:syncReconciliationFromVb', (_e, projectId: number, month: string) =>
    syncReconciliationRowsFromVb(appDb, projectId, month),
  );

  ipcMain.handle('hr:linkReconciliationWorker', (_e, reconciliationId: number, workerId: number) =>
    linkPartnerRowToWorker(appDb, reconciliationId, workerId),
  );

  ipcMain.handle('hr:quickCreateWorkerFromReconciliation', (_e, reconciliationId: number) =>
    quickCreateWorkerFromPartnerRow(appDb, reconciliationId),
  );

  /* ==================== SALARY ADVANCES ==================== */

  ipcMain.handle(
    'hr:listSalaryAdvances',
    (
      _e,
      filter?: {
        month?: string;
        scope?: AdvanceScope | 'all';
        projectId?: number;
        status?: 'paid' | 'cancelled' | 'all';
        search?: string;
      },
    ) => listAdvances(appDb, filter),
  );

  ipcMain.handle('hr:saveSalaryAdvance', (_e, advance: Omit<SalaryAdvance, 'id'> & { id?: number }) =>
    updateOrCreateSalaryAdvance(appDb, advance),
  );

  ipcMain.handle('hr:saveSalaryAdvancesBulk', (_e, advances: Array<Omit<SalaryAdvance, 'id'>>) =>
    createBatchAdvances(
      appDb,
      advances.map((a) => ({
        scope: a.scope,
        employeeId: a.employeeId,
        workerId: a.workerId,
        projectId: a.projectId,
        periodMonth: a.periodMonth,
        advanceDate: a.advanceDate,
        amount: a.amount,
        method: a.method,
        note: a.note,
      })),
    ),
  );

  ipcMain.handle('hr:cancelSalaryAdvance', (_e, id: number) => cancelAdvance(appDb, id));

  /* ==================== OUTSOURCED PAYROLL & EXTRA COSTS ==================== */

  ipcMain.handle('hr:getOutsourcedPayroll', (_e, projectId: number, month: string) =>
    getProjectPayrollSheet(appDb, projectId, month),
  );

  ipcMain.handle('hr:saveOutsourcedPayrollInput', (_e, input: OutsourcedPayrollInput) =>
    saveOutsourcedPayrollInput(appDb, input),
  );

  ipcMain.handle('hr:listProjectExtraCosts', (_e, projectId: number, month: string) =>
    listProjectExtraCosts(appDb, projectId, month),
  );

  ipcMain.handle(
    'hr:saveProjectExtraCost',
    (_e, cost: Omit<ProjectExtraCost, 'id'> & { id?: number }) => saveProjectExtraCost(appDb, cost),
  );

  ipcMain.handle('hr:deleteProjectExtraCost', (_e, id: number) => deleteProjectExtraCost(appDb, id));

  ipcMain.handle('hr:getProjectCostSummary', (_e, projectId: number, month: string) =>
    getProjectCostSummary(appDb, projectId, month),
  );

  /* ==================== PAYSLIPS & EXPORTS ==================== */

  ipcMain.handle(
    'hr:buildPayslipViews',
    (_e, params: { scope: AdvanceScope; month: string; projectId?: number; ids: number[] }) =>
      buildPayslipViewsInternal(appDb, params),
  );

  ipcMain.handle(
    'hr:exportPayslipsPdf',
    async (
      _e,
      params: {
        scope: AdvanceScope;
        month: string;
        projectId?: number;
        ids: number[];
        mode: 'merged' | 'separate';
        pageSize?: 'A4' | 'A5';
      },
    ): Promise<ExportResult> => {
      const items = buildPayslipViewsInternal(appDb, params);
      if (items.length === 0) {
        return { ok: false, message: 'Không có nhân sự nào được chọn để xuất phiếu lương.' };
      }
      const settings = getSettings(appDb);
      const tag = getScopeFileTag(appDb, params.scope, params.projectId);
      const win = getWindowOption(getMainWindow);
      const pageSize: 'A4' | 'A5' = params.pageSize === 'A4' ? 'A4' : 'A5';

      let outputPathOrDir: string;
      if (params.mode === 'merged') {
        const opts: Electron.SaveDialogOptions = {
          title: 'Lưu file PDF phiếu lương gộp',
          defaultPath: `PhieuLuong_${tag}_${params.month}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }],
        };
        const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
        if (res.canceled || !res.filePath) return { ok: false, cancelled: true };
        outputPathOrDir = res.filePath;
      } else {
        const opts: Electron.OpenDialogOptions = {
          title: 'Chọn thư mục lưu các file PDF phiếu lương riêng',
          properties: ['openDirectory', 'createDirectory'],
        };
        const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
        if (res.canceled || res.filePaths.length === 0) return { ok: false, cancelled: true };
        outputPathOrDir = res.filePaths[0];
      }

      const filePaths = await generatePayslipsPdf(items, settings.company, {
        mode: params.mode,
        outputPathOrDir,
        pageSize,
        roundingStep: settings.roundingStep,
      });
      return { ok: true, filePaths, message: `Đã xuất ${filePaths.length} file PDF phiếu lương.` };
    },
  );

  ipcMain.handle(
    'hr:exportPayslipsExcel',
    async (
      _e,
      params: {
        scope: AdvanceScope;
        month: string;
        projectId?: number;
        ids: number[];
        mode: 'merged' | 'separate';
        pageSize?: 'A4' | 'A5';
      },
    ): Promise<ExportResult> => {
      const items = buildPayslipViewsInternal(appDb, params);
      if (items.length === 0) {
        return { ok: false, message: 'Không có nhân sự nào được chọn để xuất phiếu lương.' };
      }
      const settings = getSettings(appDb);
      const tag = getScopeFileTag(appDb, params.scope, params.projectId);
      const win = getWindowOption(getMainWindow);
      const pageSize: 'A4' | 'A5' = params.pageSize === 'A4' ? 'A4' : 'A5';

      if (params.mode === 'merged') {
        const opts: Electron.SaveDialogOptions = {
          title: 'Lưu file Excel phiếu lương',
          defaultPath: `PhieuLuong_${tag}_${params.month}.xlsx`,
          filters: [{ name: 'Excel', extensions: ['xlsx'] }],
        };
        const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
        if (res.canceled || !res.filePath) return { ok: false, cancelled: true };
        await exportPayslipsExcel({
          items,
          outputPath: res.filePath,
          pageSize,
          roundingStep: settings.roundingStep,
        });
        return { ok: true, filePaths: [res.filePath], message: 'Đã xuất file Excel phiếu lương.' };
      }

      const opts: Electron.OpenDialogOptions = {
        title: 'Chọn thư mục lưu từng file Excel phiếu lương',
        properties: ['openDirectory', 'createDirectory'],
      };
      const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (res.canceled || res.filePaths.length === 0) return { ok: false, cancelled: true };
      const outDir = res.filePaths[0];
      const filePaths: string[] = [];
      for (const item of items) {
        const fileName = `PhieuLuong_${sanitizeFileNamePart(item.month)}_${sanitizeFileNamePart(item.personCode)}_${sanitizeFileNamePart(item.fullName)}.xlsx`;
        const outPath = path.join(outDir, fileName);
        await exportPayslipsExcel({
          items: [item],
          outputPath: outPath,
          pageSize,
          roundingStep: settings.roundingStep,
        });
        filePaths.push(outPath);
      }
      return { ok: true, filePaths, message: `Đã xuất ${filePaths.length} file Excel phiếu lương.` };
    },
  );

  ipcMain.handle(
    'hr:exportReportExcel',
    async (
      _e,
      params: {
        type:
          | 'office_attendance'
          | 'annual_leave'
          | 'office_payroll'
          | 'project_attendance'
          | 'reconciliation'
          | 'salary_advances'
          | 'project_payroll';
        month?: string;
        year?: number;
        projectId?: number;
      },
    ): Promise<ExportResult> => {
      const settings = getSettings(appDb);
      const month = params.month ?? new Date().toISOString().slice(0, 7);
      const year = params.year ?? Number(month.slice(0, 4));
      const project = params.projectId
        ? listProjects(appDb).find((p) => p.id === params.projectId)
        : undefined;
      const projCode = project ? sanitizeFileNamePart(project.code) : 'DA';

      let defaultName = `BaoCao_${month}.xlsx`;
      if (params.type === 'office_attendance') defaultName = `BangCong_VanPhong_${month}.xlsx`;
      else if (params.type === 'annual_leave') defaultName = `SoPhepNam_${year}.xlsx`;
      else if (params.type === 'office_payroll') defaultName = `BangLuong_VanPhong_${month}.xlsx`;
      else if (params.type === 'project_attendance') defaultName = `BangCong_DuAn_${projCode}_${month}.xlsx`;
      else if (params.type === 'reconciliation') defaultName = `DoiChieuCong_${projCode}_${month}.xlsx`;
      else if (params.type === 'salary_advances') {
        const suffix = params.month
          ? `${params.month}${project ? `_${projCode}` : ''}`
          : `TatCa${project ? `_${projCode}` : ''}`;
        defaultName = `SoTamUng_${suffix}.xlsx`;
      }
      else if (params.type === 'project_payroll') defaultName = `BangLuong_DuAn_${projCode}_${month}.xlsx`;

      const win = getWindowOption(getMainWindow);
      const opts: Electron.SaveDialogOptions = {
        title: `Xuất báo cáo Excel (${formatMonthVi(month)})`,
        defaultPath: defaultName,
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      };
      const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return { ok: false, cancelled: true };

      const outputPath = res.filePath;
      if (params.type === 'office_attendance') {
        const period = getOrCreatePayrollPeriod(appDb, month);
        await exportOfficeAttendanceExcel({
          month,
          employees: listOfficeEmployees(appDb),
          attendanceRows: getOfficeAttendanceMonth(appDb, month),
          standardDays: period.officeStandardDays,
          outputPath,
          company: settings.company,
        });
      } else if (params.type === 'annual_leave') {
        await exportAnnualLeaveExcel({
          year,
          balances: listAnnualLeaveBalances(appDb, year),
          requests: listLeaveRequests(appDb, { year }),
          outputPath,
          company: settings.company,
        });
      } else if (params.type === 'office_payroll') {
        const period = getOrCreatePayrollPeriod(appDb, month);
        await exportOfficePayrollExcel({
          month,
          rows: getOfficePayrollSheet(appDb, month),
          standardDays: period.officeStandardDays,
          outputPath,
          company: settings.company,
        });
      } else if (params.type === 'salary_advances') {
        const targetMonth = params.month || undefined;
        await exportAdvancesExcel({
          month: targetMonth ?? 'Tất cả',
          advances: listAdvances(appDb, {
            month: targetMonth,
            projectId: params.projectId,
          }),
          outputPath,
          company: settings.company,
        });
      } else {
        if (!project) {
          throw new Error('Vui lòng chọn dự án trước khi xuất báo cáo dự án.');
        }
        if (params.type === 'project_attendance') {
          const state = getProjectPeriodState(appDb, project.id, month);
          const roster = listProjectRosterForMonth(appDb, project.id, month);
          const workers = listWorkers(appDb, { projectId: project.id });
          await exportProjectAttendanceExcel({
            project,
            month,
            mode: state.attendanceMode,
            workers,
            assignments: roster,
            dailyRows: getProjectDailyAttendance(appDb, project.id, month),
            summaryRows: getProjectSummaryAttendance(appDb, project.id, month),
            outputPath,
            company: settings.company,
          });
        } else if (params.type === 'reconciliation') {
          await exportReconciliationExcel({
            project,
            month,
            rows: getPartnerReconciliations(appDb, project.id, month),
            outputPath,
            company: settings.company,
          });
        } else if (params.type === 'project_payroll') {
          await exportProjectPayrollExcel({
            project,
            month,
            rows: getProjectPayrollSheet(appDb, project.id, month),
            summary: getProjectCostSummary(appDb, project.id, month),
            extraCosts: listProjectExtraCosts(appDb, project.id, month),
            outputPath,
            company: settings.company,
          });
        }
      }

      return { ok: true, filePaths: [outputPath], message: 'Xuất báo cáo Excel thành công.' };
    },
  );

  ipcMain.handle(
    'hr:downloadExcelTemplate',
    async (
      _e,
      type: 'office_attendance' | 'outsourced_workers' | 'partner_attendance',
    ): Promise<ExportResult> => {
      const defaultName =
        type === 'office_attendance'
          ? 'Mau_BangCong_VP.xlsx'
          : type === 'outsourced_workers'
            ? 'Mau_DanhSach_CongNhan.xlsx'
            : 'Mau_CongDoiTac.xlsx';
      const win = getWindowOption(getMainWindow);
      const opts: Electron.SaveDialogOptions = {
        title: 'Lưu file Excel mẫu',
        defaultPath: defaultName,
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      };
      const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return { ok: false, cancelled: true };

      const kind = type === 'outsourced_workers' ? 'workers' : type;
      await exportImportTemplate(kind, res.filePath);
      return { ok: true, filePaths: [res.filePath], message: 'Đã tải file Excel mẫu.' };
    },
  );

  ipcMain.handle(
    'hr:importOfficeAttendanceExcel',
    async (
      _e,
      month: string,
    ): Promise<{ ok: boolean; cancelled?: boolean; imported?: number; warnings?: string[] }> => {
      const win = getWindowOption(getMainWindow);
      const opts: Electron.OpenDialogOptions = {
        title: 'Chọn file Excel bảng chấm công văn phòng',
        properties: ['openFile'],
        filters: [{ name: 'Excel', extensions: ['xlsx', 'xls'] }],
      };
      const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (res.canceled || res.filePaths.length === 0) return { ok: false, cancelled: true };

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(res.filePaths[0]);
      const ws = wb.worksheets[0];
      if (!ws) return { ok: false, warnings: ['File Excel không có sheet nào.'] };

      const headerRowIdx = findHeaderRowIndex(ws, 'mã nv');
      const headerRow = ws.getRow(headerRowIdx);
      const dayColMap = new Map<number, number>();
      let codeCol = 1;
      let otNormalCol: number | null = null;
      let otWeekendCol: number | null = null;
      let otHolidayCol: number | null = null;
      let noteCol: number | null = null;

      for (let c = 1; c <= headerRow.cellCount; c++) {
        const label = extractCellString(headerRow.getCell(c).value).toLowerCase();
        if (label.includes('mã nv') || label.includes('ma nv')) codeCol = c;
        else if (/^\d{1,2}$/.test(label)) {
          const d = Number(label);
          if (d >= 1 && d <= 31) dayColMap.set(d, c);
        } else if (label.includes('ot thường') || label.includes('ot 150')) otNormalCol = c;
        else if (label.includes('ot cn') || label.includes('ot 200')) otWeekendCol = c;
        else if (label.includes('ot lễ') || label.includes('ot 300')) otHolidayCol = c;
        else if (label.includes('ghi chú')) noteCol = c;
      }

      const [yearStr, monthStr] = month.split('-');
      const daysInMonth = new Date(Date.UTC(Number(yearStr), Number(monthStr), 0)).getUTCDate();
      const empByCode = new Map(
        listOfficeEmployees(appDb).map((emp) => [emp.employeeCode.trim().toUpperCase(), emp]),
      );

      const cellsToSave: OfficeAttendanceRow[] = [];
      const warnings: string[] = [];
      let importedEmployees = 0;

      for (let r = headerRowIdx + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const empCode = extractCellString(row.getCell(codeCol).value).toUpperCase();
        if (!empCode) continue;
        const emp = empByCode.get(empCode);
        if (!emp) {
          warnings.push(`Dòng ${r}: Không tìm thấy nhân viên có mã "${empCode}".`);
          continue;
        }
        importedEmployees += 1;
        const otNormal = otNormalCol ? parseNumOrZero(row.getCell(otNormalCol).value) : 0;
        const otWeekend = otWeekendCol ? parseNumOrZero(row.getCell(otWeekendCol).value) : 0;
        const otHoliday = otHolidayCol ? parseNumOrZero(row.getCell(otHolidayCol).value) : 0;
        const note = noteCol ? extractCellString(row.getCell(noteCol).value) : '';

        let otAttached = false;
        for (let d = 1; d <= daysInMonth; d++) {
          const col = dayColMap.get(d);
          if (!col) continue;
          const rawCode = extractCellString(row.getCell(col).value).toUpperCase();
          const code: OfficeAttendanceCode = VALID_OFFICE_CODES.has(rawCode)
            ? (rawCode as OfficeAttendanceCode)
            : null;
          if (rawCode && !code && rawCode !== 'CN') {
            warnings.push(`Dòng ${r}, ngày ${d}: Ký hiệu "${rawCode}" không hợp lệ (đã bỏ qua).`);
          }
          const workDate = `${month}-${String(d).padStart(2, '0')}`;
          const attachOt = !otAttached && (otNormal > 0 || otWeekend > 0 || otHoliday > 0);
          if (code !== null || attachOt) {
            cellsToSave.push({
              employeeId: emp.id,
              workDate,
              code,
              otNormal: attachOt ? otNormal : 0,
              otWeekend: attachOt ? otWeekend : 0,
              otHoliday: attachOt ? otHoliday : 0,
              leaveRequestId: null,
              note: attachOt ? note : '',
            });
            if (attachOt) otAttached = true;
          }
        }
      }

      if (cellsToSave.length > 0) {
        upsertOfficeAttendanceCells(appDb, month, cellsToSave);
      }
      return { ok: true, imported: importedEmployees, warnings };
    },
  );

  ipcMain.handle(
    'hr:importOutsourcedWorkersExcel',
    async (
      _e,
      projectId: number,
    ): Promise<{ ok: boolean; cancelled?: boolean; imported?: number; warnings?: string[] }> => {
      const win = getWindowOption(getMainWindow);
      const opts: Electron.OpenDialogOptions = {
        title: 'Chọn file Excel danh sách công nhân cung ứng',
        properties: ['openFile'],
        filters: [{ name: 'Excel', extensions: ['xlsx', 'xls'] }],
      };
      const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (res.canceled || res.filePaths.length === 0) return { ok: false, cancelled: true };

      const filePath = res.filePaths[0];
      const inspection = await inspectExcelWorkbook(filePath);
      if (!inspection.selectedSheet) {
        return { ok: false, warnings: ['File Excel không có sheet hợp lệ.'] };
      }

      const blankMapping = {
        sheetName: inspection.selectedSheet,
        headerRow: inspection.previewRows[0]?.rowNumber ?? 1,
        workerCodeCol: null,
        factoryCardCodeCol: null,
        fullNameCol: null,
        phoneCol: null,
        citizenIdCol: null,
        bankAccountCol: null,
        bankNameCol: null,
        startDateCol: null,
        noteCol: null,
      };
      const pass1 = await parseWorkerExcelRows(filePath, blankMapping);
      const parsed = await parseWorkerExcelRows(filePath, pass1.suggestedMapping);

      const batchResult = importWorkersBatch(
        appDb,
        projectId,
        parsed.rows.map((r) => ({
          workerCode: r.workerCode || undefined,
          fullName: r.fullName,
          factoryCardCode: r.factoryCardCode,
          phone: r.phone,
          citizenId: r.citizenId,
          bankAccount: r.bankAccount,
          bankName: r.bankName,
          startDate: r.startDate || undefined,
          note: r.note,
        })),
      );

      return { ok: true, imported: batchResult.imported, warnings: parsed.warnings };
    },
  );

  ipcMain.handle(
    'hr:previewOutsourcedWorkersExcel',
    async (
      _e,
      filePath?: string,
      mappingOverride?: Partial<WorkerColumnMapping>,
      autoDetect?: boolean,
    ): Promise<WorkerImportPreview | null> => {
      const isInitialPick = !filePath && !mappingOverride;
      let targetPath = filePath;
      if (!targetPath) {
        const win = getWindowOption(getMainWindow);
        const opts: Electron.OpenDialogOptions = {
          title: 'Chọn file Excel danh sách công nhân cung ứng',
          properties: ['openFile'],
          filters: [{ name: 'Excel', extensions: ['xlsx', 'xls'] }],
        };
        const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
        if (res.canceled || res.filePaths.length === 0) return null;
        targetPath = res.filePaths[0];
      }

      const inspection = await inspectExcelWorkbook(targetPath, mappingOverride?.sheetName);
      if (!inspection.selectedSheet) {
        return {
          filePath: targetPath,
          sheets: inspection.sheets,
          selectedSheet: '',
          headers: [],
          suggestedMapping: {
            sheetName: '',
            headerRow: 1,
            workerCodeCol: null,
            factoryCardCodeCol: null,
            fullNameCol: null,
            phoneCol: null,
            citizenIdCol: null,
            bankAccountCol: null,
            bankNameCol: null,
            startDateCol: null,
            noteCol: null,
          },
          rows: [],
          warnings: ['File Excel không có sheet hợp lệ.'],
        };
      }

      const baseMapping: WorkerColumnMapping = {
        sheetName: mappingOverride?.sheetName ?? inspection.selectedSheet,
        headerRow: mappingOverride?.headerRow ?? inspection.previewRows[0]?.rowNumber ?? 1,
        workerCodeCol: mappingOverride?.workerCodeCol ?? null,
        factoryCardCodeCol: mappingOverride?.factoryCardCodeCol ?? null,
        fullNameCol: mappingOverride?.fullNameCol ?? null,
        phoneCol: mappingOverride?.phoneCol ?? null,
        citizenIdCol: mappingOverride?.citizenIdCol ?? null,
        bankAccountCol: mappingOverride?.bankAccountCol ?? null,
        bankNameCol: mappingOverride?.bankNameCol ?? null,
        startDateCol: mappingOverride?.startDateCol ?? null,
        noteCol: mappingOverride?.noteCol ?? null,
      };

      const shouldAutoDetect = autoDetect ?? isInitialPick;
      const firstPass = await parseWorkerExcelRows(targetPath, baseMapping);
      if (!shouldAutoDetect) {
        return firstPass;
      }
      return parseWorkerExcelRows(targetPath, firstPass.suggestedMapping);
    },
  );

  ipcMain.handle(
    'hr:applyOutsourcedWorkersExcel',
    async (
      _e,
      params: {
        projectId: number;
        filePath: string;
        mapping: WorkerColumnMapping;
      },
    ): Promise<{ ok: boolean; imported: number; created: number; updated: number; warnings: string[] }> => {
      const parsed = await parseWorkerExcelRows(params.filePath, params.mapping);
      const batchResult = importWorkersBatch(
        appDb,
        params.projectId,
        parsed.rows.map((r) => ({
          workerCode: r.workerCode || undefined,
          fullName: r.fullName,
          factoryCardCode: r.factoryCardCode,
          phone: r.phone,
          citizenId: r.citizenId,
          bankAccount: r.bankAccount,
          bankName: r.bankName,
          startDate: r.startDate || undefined,
          note: r.note,
        })),
      );
      return {
        ok: true,
        imported: batchResult.imported,
        created: batchResult.created,
        updated: batchResult.updated,
        warnings: parsed.warnings,
      };
    },
  );
}
