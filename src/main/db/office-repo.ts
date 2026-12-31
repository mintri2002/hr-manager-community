import {
  countWorkingDaysInMonth,
  countWorkingDaysInRange,
  isWorkingDay,
  listMonthDates,
} from '../../shared/date-utils';
import { calculateOfficePayroll, summarizeOfficeAttendance } from '../../shared/payroll-engine';
import type {
  AnnualLeaveBalance,
  AppSettings,
  EmployeeStatus,
  KpiInputMode,
  LeaveConflictStrategy,
  LeaveRequest,
  LeaveSession,
  LeaveStatus,
  LeaveType,
  OfficeAllowance,
  OfficeAttendanceCode,
  OfficeAttendanceRow,
  OfficeEmployee,
  OfficePayrollInput,
  OfficePayrollResult,
  OfficePayrollRow,
  PayrollPeriod,
  PeriodStatus,
  WorkSchedule,
} from '../../shared/types';
import { sumPaidOfficeAdvances } from './advances-repo';
import type { AppDatabase } from './database';
import { getSettings } from './settings-repo';

type PayrollCalcSettings = Pick<
  AppSettings,
  | 'hoursPerDayOffice'
  | 'capOfficeRateRatio'
  | 'lateGraceCount'
  | 'lateFinePerTime'
  | 'officeOtRateNormal'
  | 'officeOtRateWeekend'
  | 'officeOtRateHoliday'
  | 'roundingStep'
>;

interface OfficeRatesSnapshot {
  employee: OfficeEmployee;
  standardDays: number;
  settings: PayrollCalcSettings;
}

export interface OfficeEmployeeFilter {
  status?: EmployeeStatus | 'all';
  department?: string;
  search?: string;
}

export type SaveOfficeEmployeeInput = Omit<OfficeEmployee, 'id' | 'allowances'> & {
  id?: number;
  allowances?: OfficeAllowance[];
};

export interface SaveAnnualLeaveBalanceInput {
  employeeId: number;
  year: number;
  carryOverDays: number;
  annualQuotaDays: number;
  adjustmentDays: number;
  adjustmentNote?: string;
}

export interface LeaveRequestFilter {
  year?: number;
  month?: string;
  status?: LeaveStatus | 'all';
  employeeId?: number;
}

export interface CreateLeaveRequestInput {
  employeeId: number;
  leaveType: LeaveType;
  otherRegimePaid?: boolean;
  startDate: string;
  endDate: string;
  session: LeaveSession;
  reason?: string;
}

export interface LeaveApprovalPreview {
  workingDates: string[];
  conflictDates: Array<{
    workDate: string;
    existingCode: Exclude<OfficeAttendanceCode, null>;
  }>;
  remainingAfter: number | null;
  willOverdraft: boolean;
}

interface PeriodDbRow {
  month: string;
  office_standard_days: number;
  office_status: PeriodStatus;
  locked_at: string | null;
  created_at: string;
  updated_at: string;
}

interface EmployeeDbRow {
  id: number;
  employee_code: string;
  full_name: string;
  department: string;
  position: string;
  phone: string;
  citizen_id: string;
  bank_account: string;
  bank_name: string;
  start_date: string;
  end_date: string | null;
  status: EmployeeStatus;
  base_salary: number;
  insurance_salary: number;
  insurance_enabled: number;
  bhxh_rate: number;
  bhyt_rate: number;
  bhtn_rate: number;
  fixed_deduction: number;
  kpi_mode: KpiInputMode;
  kpi_base_amount: number;
  annual_leave_quota: number;
  note: string;
  created_at: string;
  updated_at: string;
}

interface AllowanceDbRow {
  id: number;
  employee_id: number;
  name: string;
  amount: number;
  calc_basis: OfficeAllowance['calcBasis'];
}

interface AttendanceDbRow {
  id: number;
  employee_id: number;
  work_date: string;
  code: OfficeAttendanceCode;
  ot_normal: number;
  ot_weekend: number;
  ot_holiday: number;
  leave_request_id: number | null;
  note: string;
}

interface LeaveBalanceDbRow {
  id: number;
  employee_id: number;
  year: number;
  carry_over_days: number;
  annual_quota_days: number;
  adjustment_days: number;
  adjustment_note: string;
}

interface LeaveRequestDbRow {
  id: number;
  employee_id: number;
  employee_code: string;
  employee_name: string;
  leave_type: LeaveType;
  other_regime_paid: number;
  start_date: string;
  end_date: string;
  session: LeaveSession;
  total_days: number;
  reason: string;
  status: LeaveStatus;
  created_at: string;
  updated_at: string;
}

interface PayrollInputDbRow {
  id: number;
  employee_id: number;
  month: string;
  kpi_percent: number;
  kpi_manual_amount: number | null;
  other_bonus: number;
  personal_income_tax: number;
  other_deduction: number;
  note: string;
}

interface SnapshotDbRow {
  employee_id: number;
  month: string;
  input_json: string;
  rates_json: string;
  result_json: string;
  net_pay: number;
}

function assertValidMonth(month: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error(`Kỳ lương không hợp lệ (${month}). Định dạng đúng là YYYY-MM.`);
  }
}

function assertValidDate(dateIso: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(dateIso)) {
    throw new Error(`Ngày không hợp lệ (${dateIso}). Định dạng đúng là YYYY-MM-DD.`);
  }
}

function pickCalcSettings(settings: AppSettings): PayrollCalcSettings {
  return {
    hoursPerDayOffice: settings.hoursPerDayOffice,
    capOfficeRateRatio: settings.capOfficeRateRatio,
    lateGraceCount: settings.lateGraceCount,
    lateFinePerTime: settings.lateFinePerTime,
    officeOtRateNormal: settings.officeOtRateNormal,
    officeOtRateWeekend: settings.officeOtRateWeekend,
    officeOtRateHoliday: settings.officeOtRateHoliday,
    roundingStep: settings.roundingStep,
  };
}

function mapPeriodRow(row: PeriodDbRow): PayrollPeriod {
  return {
    month: row.month,
    officeStandardDays: row.office_standard_days,
    officeStatus: row.office_status,
    lockedAt: row.locked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAllowanceRow(row: AllowanceDbRow): OfficeAllowance {
  return {
    id: row.id,
    employeeId: row.employee_id,
    name: row.name,
    amount: row.amount,
    calcBasis: row.calc_basis,
  };
}

function mapEmployeeRow(row: EmployeeDbRow, allowances: OfficeAllowance[]): OfficeEmployee {
  return {
    id: row.id,
    employeeCode: row.employee_code,
    fullName: row.full_name,
    department: row.department,
    position: row.position,
    phone: row.phone,
    citizenId: row.citizen_id,
    bankAccount: row.bank_account,
    bankName: row.bank_name,
    startDate: row.start_date,
    endDate: row.end_date,
    status: row.status,
    baseSalary: row.base_salary,
    insuranceSalary: row.insurance_salary,
    insuranceEnabled: row.insurance_enabled === 1,
    bhxhRate: row.bhxh_rate,
    bhytRate: row.bhyt_rate,
    bhtnRate: row.bhtn_rate,
    fixedDeduction: row.fixed_deduction,
    kpiMode: row.kpi_mode,
    kpiBaseAmount: row.kpi_base_amount,
    annualLeaveQuota: row.annual_leave_quota,
    allowances,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAttendanceRow(row: AttendanceDbRow): OfficeAttendanceRow {
  return {
    id: row.id,
    employeeId: row.employee_id,
    workDate: row.work_date,
    code: row.code,
    otNormal: row.ot_normal,
    otWeekend: row.ot_weekend,
    otHoliday: row.ot_holiday,
    leaveRequestId: row.leave_request_id,
    note: row.note,
  };
}

function mapLeaveRequestRow(row: LeaveRequestDbRow): LeaveRequest {
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeCode: row.employee_code,
    employeeName: row.employee_name,
    leaveType: row.leave_type,
    otherRegimePaid: row.other_regime_paid === 1,
    startDate: row.start_date,
    endDate: row.end_date,
    session: row.session,
    totalDays: row.total_days,
    reason: row.reason,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPayrollInputRow(row: PayrollInputDbRow): OfficePayrollInput {
  return {
    id: row.id,
    employeeId: row.employee_id,
    month: row.month,
    kpiPercent: row.kpi_percent,
    kpiManualAmount: row.kpi_manual_amount,
    otherBonus: row.other_bonus,
    personalIncomeTax: row.personal_income_tax,
    otherDeduction: row.other_deduction,
    note: row.note,
  };
}

function defaultPayrollInput(employeeId: number, month: string): OfficePayrollInput {
  return {
    employeeId,
    month,
    kpiPercent: 0,
    kpiManualAmount: null,
    otherBonus: 0,
    personalIncomeTax: 0,
    otherDeduction: 0,
    note: '',
  };
}

function assertOfficePeriodUnlocked(db: AppDatabase, month: string): void {
  assertValidMonth(month);
  const row = db
    .getRawDb()
    .prepare('SELECT office_status FROM payroll_periods WHERE month = ?')
    .get(month) as { office_status: PeriodStatus } | undefined;
  if (row?.office_status === 'locked') {
    throw new Error(`Kỳ lương văn phòng tháng ${month} đã chốt, không thể chỉnh sửa dữ liệu.`);
  }
}

function readPeriodOrDefault(db: AppDatabase, month: string, schedule: WorkSchedule): PayrollPeriod {
  const row = db
    .getRawDb()
    .prepare(
      `SELECT month, office_standard_days, office_status, locked_at, created_at, updated_at
       FROM payroll_periods WHERE month = ?`,
    )
    .get(month) as PeriodDbRow | undefined;
  if (row) {
    return mapPeriodRow(row);
  }
  return {
    month,
    officeStandardDays: countWorkingDaysInMonth(month, schedule),
    officeStatus: 'draft',
    lockedAt: null,
  };
}

function loadAllowancesByEmployee(db: AppDatabase, employeeIds?: number[]): Map<number, OfficeAllowance[]> {
  const map = new Map<number, OfficeAllowance[]>();
  const raw = db.getRawDb();
  let rows: AllowanceDbRow[];
  if (employeeIds && employeeIds.length > 0) {
    const placeholders = employeeIds.map(() => '?').join(', ');
    rows = raw
      .prepare(
        `SELECT id, employee_id, name, amount, calc_basis
         FROM office_employee_allowances
         WHERE employee_id IN (${placeholders})
         ORDER BY id ASC`,
      )
      .all(...employeeIds) as unknown as AllowanceDbRow[];
  } else {
    rows = raw
      .prepare(
        `SELECT id, employee_id, name, amount, calc_basis
         FROM office_employee_allowances
         ORDER BY id ASC`,
      )
      .all() as unknown as AllowanceDbRow[];
  }

  for (const row of rows) {
    const list = map.get(row.employee_id) ?? [];
    list.push(mapAllowanceRow(row));
    map.set(row.employee_id, list);
  }
  return map;
}

function annualWeightOfCode(code: OfficeAttendanceCode): number {
  if (code === 'P') return 1;
  if (code === 'P/2') return 0.5;
  return 0;
}

function computeUsedAnnualLeaveDays(db: AppDatabase, employeeId: number, year: number): number {
  const row = db
    .getRawDb()
    .prepare(
      `SELECT COALESCE(SUM(
         CASE
           WHEN code = 'P' THEN 1.0
           WHEN code = 'P/2' THEN 0.5
           ELSE 0.0
         END
       ), 0) AS used_days
       FROM office_attendance_daily
       WHERE employee_id = ? AND work_date LIKE ?`,
    )
    .get(employeeId, `${year}-%`) as { used_days: number } | undefined;
  return row?.used_days ?? 0;
}

function computeAnnualLeaveBalanceForEmployeeYear(
  db: AppDatabase,
  employeeId: number,
  year: number,
): AnnualLeaveBalance {
  const raw = db.getRawDb();
  const empRow = raw
    .prepare('SELECT id, employee_code, full_name, department, annual_leave_quota FROM office_employees WHERE id = ?')
    .get(employeeId) as
    | { id: number; employee_code: string; full_name: string; department: string; annual_leave_quota: number }
    | undefined;
  if (!empRow) {
    throw new Error(`Không tìm thấy nhân viên văn phòng #${employeeId}.`);
  }

  const balRow = raw
    .prepare(
      `SELECT id, employee_id, year, carry_over_days, annual_quota_days, adjustment_days, adjustment_note
       FROM annual_leave_balances
       WHERE employee_id = ? AND year = ?`,
    )
    .get(employeeId, year) as LeaveBalanceDbRow | undefined;

  const carryOverDays = balRow?.carry_over_days ?? 0;
  const annualQuotaDays = balRow?.annual_quota_days ?? empRow.annual_leave_quota;
  const adjustmentDays = balRow?.adjustment_days ?? 0;
  const adjustmentNote = balRow?.adjustment_note ?? '';
  const totalQuota = carryOverDays + annualQuotaDays + adjustmentDays;
  const usedDays = computeUsedAnnualLeaveDays(db, employeeId, year);

  return {
    id: balRow?.id,
    employeeId: empRow.id,
    employeeCode: empRow.employee_code,
    employeeName: empRow.full_name,
    department: empRow.department,
    year,
    carryOverDays,
    annualQuotaDays,
    adjustmentDays,
    adjustmentNote,
    totalQuota,
    usedDays,
    remainingDays: totalQuota - usedDays,
  };
}

function getLeaveRequestRowById(db: AppDatabase, id: number): LeaveRequestDbRow | undefined {
  return db
    .getRawDb()
    .prepare(
      `SELECT
         lr.id, lr.employee_id, oe.employee_code, oe.full_name AS employee_name,
         lr.leave_type, lr.other_regime_paid, lr.start_date, lr.end_date,
         lr.session, lr.total_days, lr.reason, lr.status, lr.created_at, lr.updated_at
       FROM leave_requests lr
       JOIN office_employees oe ON oe.id = lr.employee_id
       WHERE lr.id = ?`,
    )
    .get(id) as LeaveRequestDbRow | undefined;
}

function isEmployeeActiveOnDate(
  emp: { start_date: string; end_date: string | null },
  dateIso: string,
): boolean {
  if (emp.start_date && dateIso < emp.start_date) return false;
  if (emp.end_date && dateIso > emp.end_date) return false;
  return true;
}

/* ==================== PERIODS ==================== */

export function getOrCreatePayrollPeriod(db: AppDatabase, month: string): PayrollPeriod {
  assertValidMonth(month);
  const raw = db.getRawDb();
  const existing = raw
    .prepare(
      `SELECT month, office_standard_days, office_status, locked_at, created_at, updated_at
       FROM payroll_periods WHERE month = ?`,
    )
    .get(month) as PeriodDbRow | undefined;
  if (existing) {
    return mapPeriodRow(existing);
  }

  const settings = getSettings(db);
  const standardDays = countWorkingDaysInMonth(month, settings.workSchedule);
  const now = new Date().toISOString();

  raw
    .prepare(
      `INSERT INTO payroll_periods (month, office_standard_days, office_status, locked_at, created_at, updated_at)
       VALUES (?, ?, 'draft', NULL, ?, ?)`,
    )
    .run(month, standardDays, now, now);

  db.markDirty();
  const created = raw
    .prepare(
      `SELECT month, office_standard_days, office_status, locked_at, created_at, updated_at
       FROM payroll_periods WHERE month = ?`,
    )
    .get(month) as unknown as PeriodDbRow;
  return mapPeriodRow(created);
}

export function updateOfficeStandardDays(db: AppDatabase, month: string, days: number): PayrollPeriod {
  assertValidMonth(month);
  if (!Number.isFinite(days) || days <= 0) {
    throw new Error('Số ngày công chuẩn phải lớn hơn 0.');
  }
  return db.transaction(() => {
    getOrCreatePayrollPeriod(db, month);
    assertOfficePeriodUnlocked(db, month);
    const snapshotCount = (
      db
        .getRawDb()
        .prepare('SELECT COUNT(*) AS cnt FROM office_payroll_snapshots WHERE month = ?')
        .get(month) as { cnt: number }
    ).cnt;
    if (snapshotCount > 0) {
      throw new Error(
        `Kỳ lương văn phòng tháng ${month} đang giữ đơn giá chốt từ bản chụp cũ. Vui lòng chọn "Cập nhật lại đơn giá từ hồ sơ hiện tại" trước khi đổi số ngày công chuẩn.`,
      );
    }
    const now = new Date().toISOString();
    db.getRawDb()
      .prepare('UPDATE payroll_periods SET office_standard_days = ?, updated_at = ? WHERE month = ?')
      .run(days, now, month);
    db.markDirty();
    const row = db
      .getRawDb()
      .prepare(
        `SELECT month, office_standard_days, office_status, locked_at, created_at, updated_at
         FROM payroll_periods WHERE month = ?`,
      )
      .get(month) as unknown as PeriodDbRow;
    return mapPeriodRow(row);
  });
}

/* ==================== EMPLOYEES ==================== */

export function listOfficeEmployees(
  db: AppDatabase,
  filter: OfficeEmployeeFilter = {},
): OfficeEmployee[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filter.status && filter.status !== 'all') {
    conditions.push('status = ?');
    params.push(filter.status);
  }
  if (filter.department && filter.department.trim().length > 0) {
    conditions.push('department = ?');
    params.push(filter.department.trim());
  }
  if (filter.search && filter.search.trim().length > 0) {
    const like = `%${filter.search.trim()}%`;
    conditions.push(
      '(employee_code LIKE ? OR full_name LIKE ? OR phone LIKE ? OR citizen_id LIKE ? OR position LIKE ?)',
    );
    params.push(like, like, like, like, like);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .getRawDb()
    .prepare(`SELECT * FROM office_employees ${whereClause} ORDER BY employee_code ASC, id ASC`)
    .all(...params) as unknown as EmployeeDbRow[];

  if (rows.length === 0) return [];
  const allowancesMap = loadAllowancesByEmployee(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((row) => mapEmployeeRow(row, allowancesMap.get(row.id) ?? []));
}

export function getOfficeEmployee(db: AppDatabase, id: number): OfficeEmployee | null {
  const row = db
    .getRawDb()
    .prepare('SELECT * FROM office_employees WHERE id = ?')
    .get(id) as EmployeeDbRow | undefined;
  if (!row) return null;
  const allowancesMap = loadAllowancesByEmployee(db, [row.id]);
  return mapEmployeeRow(row, allowancesMap.get(row.id) ?? []);
}

export function saveOfficeEmployee(
  db: AppDatabase,
  emp: SaveOfficeEmployeeInput,
  allowances?: OfficeAllowance[],
): OfficeEmployee {
  const code = emp.employeeCode.trim();
  const fullName = emp.fullName.trim();
  if (!code) throw new Error('Mã nhân viên không được để trống.');
  if (!fullName) throw new Error('Họ tên nhân viên không được để trống.');

  const effectiveAllowances = allowances !== undefined ? allowances : (emp.allowances ?? []);

  return db.transaction(() => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();
    let employeeId: number;

    if (emp.id != null) {
      const existing = raw
        .prepare('SELECT id FROM office_employees WHERE id = ?')
        .get(emp.id) as { id: number } | undefined;
      if (!existing) {
        throw new Error(`Không tìm thấy nhân viên văn phòng #${emp.id}.`);
      }

      raw
        .prepare(
          `UPDATE office_employees SET
             employee_code = ?, full_name = ?, department = ?, position = ?,
             phone = ?, citizen_id = ?, bank_account = ?, bank_name = ?,
             start_date = ?, end_date = ?, status = ?,
             base_salary = ?, insurance_salary = ?, insurance_enabled = ?,
             bhxh_rate = ?, bhyt_rate = ?, bhtn_rate = ?,
             fixed_deduction = ?, kpi_mode = ?, kpi_base_amount = ?,
             annual_leave_quota = ?, note = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          code,
          fullName,
          emp.department ?? '',
          emp.position ?? '',
          emp.phone ?? '',
          emp.citizenId ?? '',
          emp.bankAccount ?? '',
          emp.bankName ?? '',
          emp.startDate ?? '',
          emp.endDate ?? null,
          emp.status ?? 'active',
          emp.baseSalary ?? 0,
          emp.insuranceSalary ?? 0,
          emp.insuranceEnabled ? 1 : 0,
          emp.bhxhRate ?? 8,
          emp.bhytRate ?? 1.5,
          emp.bhtnRate ?? 1,
          emp.fixedDeduction ?? 0,
          emp.kpiMode ?? 'percent',
          emp.kpiBaseAmount ?? 0,
          emp.annualLeaveQuota ?? 12,
          emp.note ?? '',
          now,
          emp.id,
        );
      employeeId = emp.id;
    } else {
      const result = raw
        .prepare(
          `INSERT INTO office_employees (
             employee_code, full_name, department, position,
             phone, citizen_id, bank_account, bank_name,
             start_date, end_date, status,
             base_salary, insurance_salary, insurance_enabled,
             bhxh_rate, bhyt_rate, bhtn_rate,
             fixed_deduction, kpi_mode, kpi_base_amount,
             annual_leave_quota, note, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          code,
          fullName,
          emp.department ?? '',
          emp.position ?? '',
          emp.phone ?? '',
          emp.citizenId ?? '',
          emp.bankAccount ?? '',
          emp.bankName ?? '',
          emp.startDate ?? '',
          emp.endDate ?? null,
          emp.status ?? 'active',
          emp.baseSalary ?? 0,
          emp.insuranceSalary ?? 0,
          emp.insuranceEnabled ? 1 : 0,
          emp.bhxhRate ?? 8,
          emp.bhytRate ?? 1.5,
          emp.bhtnRate ?? 1,
          emp.fixedDeduction ?? 0,
          emp.kpiMode ?? 'percent',
          emp.kpiBaseAmount ?? 0,
          emp.annualLeaveQuota ?? 12,
          emp.note ?? '',
          now,
          now,
        );
      employeeId = Number(result.lastInsertRowid);
    }

    raw.prepare('DELETE FROM office_employee_allowances WHERE employee_id = ?').run(employeeId);
    const insertAllowance = raw.prepare(
      `INSERT INTO office_employee_allowances (employee_id, name, amount, calc_basis, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const a of effectiveAllowances) {
      const name = a.name.trim();
      if (!name) continue;
      insertAllowance.run(employeeId, name, a.amount ?? 0, a.calcBasis ?? 'work_days', now, now);
    }

    db.markDirty();
    const saved = getOfficeEmployee(db, employeeId);
    if (!saved) {
      throw new Error('Không thể đọc lại hồ sơ nhân viên vừa lưu.');
    }
    return saved;
  });
}

export function deleteOrDeactivateOfficeEmployee(
  db: AppDatabase,
  id: number,
): { ok: boolean; action: 'deleted' | 'deactivated' } {
  return db.transaction(() => {
    const raw = db.getRawDb();
    const existing = raw
      .prepare('SELECT id FROM office_employees WHERE id = ?')
      .get(id) as { id: number } | undefined;
    if (!existing) {
      throw new Error(`Không tìm thấy nhân viên văn phòng #${id}.`);
    }

    const advanceCount = (
      raw
        .prepare('SELECT COUNT(*) AS cnt FROM salary_advances WHERE employee_id = ?')
        .get(id) as { cnt: number }
    ).cnt;
    const snapshotCount = (
      raw
        .prepare('SELECT COUNT(*) AS cnt FROM office_payroll_snapshots WHERE employee_id = ?')
        .get(id) as { cnt: number }
    ).cnt;

    if (advanceCount > 0 || snapshotCount > 0) {
      const now = new Date().toISOString();
      raw
        .prepare(`UPDATE office_employees SET status = 'inactive', updated_at = ? WHERE id = ?`)
        .run(now, id);
      db.markDirty();
      return { ok: true, action: 'deactivated' };
    }

    raw.prepare('DELETE FROM office_employees WHERE id = ?').run(id);
    db.markDirty();
    return { ok: true, action: 'deleted' };
  });
}

/* ==================== ATTENDANCE ==================== */

export function getOfficeAttendanceMonth(db: AppDatabase, month: string): OfficeAttendanceRow[] {
  assertValidMonth(month);
  const rows = db
    .getRawDb()
    .prepare(
      `SELECT id, employee_id, work_date, code, ot_normal, ot_weekend, ot_holiday, leave_request_id, note
       FROM office_attendance_daily
       WHERE work_date LIKE ?
       ORDER BY employee_id ASC, work_date ASC`,
    )
    .all(`${month}-%`) as unknown as AttendanceDbRow[];
  return rows.map(mapAttendanceRow);
}

export function upsertOfficeAttendanceCells(
  db: AppDatabase,
  month: string,
  cells: OfficeAttendanceRow[],
): { ok: boolean } {
  assertOfficePeriodUnlocked(db, month);
  if (cells.length === 0) {
    return { ok: true };
  }

  return db.transaction(() => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();
    const stmt = raw.prepare(
      `INSERT INTO office_attendance_daily (
         employee_id, work_date, code, ot_normal, ot_weekend, ot_holiday, leave_request_id, note, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(employee_id, work_date) DO UPDATE SET
         code = excluded.code,
         ot_normal = excluded.ot_normal,
         ot_weekend = excluded.ot_weekend,
         ot_holiday = excluded.ot_holiday,
         leave_request_id = excluded.leave_request_id,
         note = excluded.note,
         updated_at = excluded.updated_at`,
    );

    for (const cell of cells) {
      assertValidDate(cell.workDate);
      if (!cell.workDate.startsWith(`${month}-`)) {
        throw new Error(
          `Ngày chấm công ${cell.workDate} không thuộc kỳ lương ${month}.`,
        );
      }
      stmt.run(
        cell.employeeId,
        cell.workDate,
        cell.code ?? null,
        Number(cell.otNormal) || 0,
        Number(cell.otWeekend) || 0,
        Number(cell.otHoliday) || 0,
        cell.leaveRequestId ?? null,
        cell.note ?? '',
        now,
        now,
      );
    }

    db.markDirty();
    return { ok: true };
  });
}

export function fillOfficeAttendanceDefaults(
  db: AppDatabase,
  month: string,
  schedule?: WorkSchedule,
): { updated: number } {
  assertOfficePeriodUnlocked(db, month);
  const effSchedule = schedule ?? getSettings(db).workSchedule;
  const workingDates = listMonthDates(month).filter((d) => isWorkingDay(d, effSchedule));

  return db.transaction(() => {
    const raw = db.getRawDb();
    const employees = raw
      .prepare(
        `SELECT id, start_date, end_date
         FROM office_employees
         WHERE status IN ('active', 'probation')
         ORDER BY employee_code ASC, id ASC`,
      )
      .all() as unknown as Array<{ id: number; start_date: string; end_date: string | null }>;

    const findStmt = raw.prepare(
      'SELECT id, code FROM office_attendance_daily WHERE employee_id = ? AND work_date = ?',
    );
    const insertStmt = raw.prepare(
      `INSERT INTO office_attendance_daily (
         employee_id, work_date, code, ot_normal, ot_weekend, ot_holiday, leave_request_id, note, created_at, updated_at
       ) VALUES (?, ?, 'X', 0, 0, 0, NULL, '', ?, ?)`,
    );
    const updateEmptyStmt = raw.prepare(
      `UPDATE office_attendance_daily SET code = 'X', updated_at = ? WHERE id = ?`,
    );

    const now = new Date().toISOString();
    let updated = 0;

    for (const emp of employees) {
      for (const dateIso of workingDates) {
        if (!isEmployeeActiveOnDate(emp, dateIso)) continue;
        const existing = findStmt.get(emp.id, dateIso) as
          | { id: number; code: OfficeAttendanceCode }
          | undefined;
        if (!existing) {
          insertStmt.run(emp.id, dateIso, now, now);
          updated += 1;
        } else if (existing.code === null) {
          updateEmptyStmt.run(now, existing.id);
          updated += 1;
        }
      }
    }

    if (updated > 0) {
      db.markDirty();
    }
    return { updated };
  });
}

export function applyOfficeHoliday(
  db: AppDatabase,
  month: string,
  dateIso: string,
): { updated: number } {
  assertOfficePeriodUnlocked(db, month);
  assertValidDate(dateIso);
  if (!dateIso.startsWith(`${month}-`)) {
    throw new Error(`Ngày lễ ${dateIso} không thuộc kỳ lương ${month}.`);
  }

  return db.transaction(() => {
    const raw = db.getRawDb();
    const employees = raw
      .prepare(
        `SELECT id, start_date, end_date
         FROM office_employees
         WHERE status IN ('active', 'probation')
         ORDER BY employee_code ASC, id ASC`,
      )
      .all() as unknown as Array<{ id: number; start_date: string; end_date: string | null }>;

    const upsertStmt = raw.prepare(
      `INSERT INTO office_attendance_daily (
         employee_id, work_date, code, ot_normal, ot_weekend, ot_holiday, leave_request_id, note, created_at, updated_at
       ) VALUES (?, ?, 'L', 0, 0, 0, NULL, '', ?, ?)
       ON CONFLICT(employee_id, work_date) DO UPDATE SET
         code = 'L',
         leave_request_id = NULL,
         updated_at = excluded.updated_at`,
    );

    const now = new Date().toISOString();
    let updated = 0;

    for (const emp of employees) {
      if (!isEmployeeActiveOnDate(emp, dateIso)) continue;
      upsertStmt.run(emp.id, dateIso, now, now);
      updated += 1;
    }

    if (updated > 0) {
      db.markDirty();
    }
    return { updated };
  });
}

/* ==================== ANNUAL LEAVE (SINGLE SOURCE OF TRUTH) ==================== */

export function listAnnualLeaveBalances(db: AppDatabase, year: number): AnnualLeaveBalance[] {
  const raw = db.getRawDb();
  const employees = raw
    .prepare(
      `SELECT id, employee_code, full_name, department, annual_leave_quota
       FROM office_employees
       ORDER BY employee_code ASC, id ASC`,
    )
    .all() as unknown as Array<{
    id: number;
    employee_code: string;
    full_name: string;
    department: string;
    annual_leave_quota: number;
  }>;

  if (employees.length === 0) return [];

  const balanceRows = raw
    .prepare(
      `SELECT id, employee_id, year, carry_over_days, annual_quota_days, adjustment_days, adjustment_note
       FROM annual_leave_balances
       WHERE year = ?`,
    )
    .all(year) as unknown as LeaveBalanceDbRow[];
  const balanceByEmp = new Map(balanceRows.map((b) => [b.employee_id, b]));

  const usedRows = raw
    .prepare(
      `SELECT employee_id, COALESCE(SUM(
         CASE
           WHEN code = 'P' THEN 1.0
           WHEN code = 'P/2' THEN 0.5
           ELSE 0.0
         END
       ), 0) AS used_days
       FROM office_attendance_daily
       WHERE work_date LIKE ?
       GROUP BY employee_id`,
    )
    .all(`${year}-%`) as unknown as Array<{ employee_id: number; used_days: number }>;
  const usedByEmp = new Map(usedRows.map((u) => [u.employee_id, u.used_days]));

  return employees.map((emp) => {
    const bal = balanceByEmp.get(emp.id);
    const carryOverDays = bal?.carry_over_days ?? 0;
    const annualQuotaDays = bal?.annual_quota_days ?? emp.annual_leave_quota;
    const adjustmentDays = bal?.adjustment_days ?? 0;
    const adjustmentNote = bal?.adjustment_note ?? '';
    const totalQuota = carryOverDays + annualQuotaDays + adjustmentDays;
    const usedDays = usedByEmp.get(emp.id) ?? 0;

    return {
      id: bal?.id,
      employeeId: emp.id,
      employeeCode: emp.employee_code,
      employeeName: emp.full_name,
      department: emp.department,
      year,
      carryOverDays,
      annualQuotaDays,
      adjustmentDays,
      adjustmentNote,
      totalQuota,
      usedDays,
      remainingDays: totalQuota - usedDays,
    };
  });
}

export function saveAnnualLeaveBalance(
  db: AppDatabase,
  input: SaveAnnualLeaveBalanceInput,
): AnnualLeaveBalance {
  if (!Number.isInteger(input.year) || input.year < 2000 || input.year > 2100) {
    throw new Error(`Năm quỹ phép không hợp lệ (${input.year}).`);
  }

  return db.transaction(() => {
    const raw = db.getRawDb();
    const empExists = raw
      .prepare('SELECT id FROM office_employees WHERE id = ?')
      .get(input.employeeId) as { id: number } | undefined;
    if (!empExists) {
      throw new Error(`Không tìm thấy nhân viên văn phòng #${input.employeeId}.`);
    }

    const now = new Date().toISOString();
    raw
      .prepare(
        `INSERT INTO annual_leave_balances (
           employee_id, year, carry_over_days, annual_quota_days, adjustment_days, adjustment_note, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(employee_id, year) DO UPDATE SET
           carry_over_days = excluded.carry_over_days,
           annual_quota_days = excluded.annual_quota_days,
           adjustment_days = excluded.adjustment_days,
           adjustment_note = excluded.adjustment_note,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.employeeId,
        input.year,
        Number(input.carryOverDays) || 0,
        Number(input.annualQuotaDays) || 0,
        Number(input.adjustmentDays) || 0,
        input.adjustmentNote ?? '',
        now,
        now,
      );

    db.markDirty();
    return computeAnnualLeaveBalanceForEmployeeYear(db, input.employeeId, input.year);
  });
}

export function listLeaveRequests(
  db: AppDatabase,
  filter: LeaveRequestFilter = {},
): LeaveRequest[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filter.year != null) {
    conditions.push('(lr.start_date LIKE ? OR lr.end_date LIKE ?)');
    params.push(`${filter.year}-%`, `${filter.year}-%`);
  }
  if (filter.month) {
    assertValidMonth(filter.month);
    conditions.push('(lr.start_date <= ? AND lr.end_date >= ?)');
    params.push(`${filter.month}-31`, `${filter.month}-01`);
  }
  if (filter.status && filter.status !== 'all') {
    conditions.push('lr.status = ?');
    params.push(filter.status);
  }
  if (filter.employeeId != null) {
    conditions.push('lr.employee_id = ?');
    params.push(filter.employeeId);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .getRawDb()
    .prepare(
      `SELECT
         lr.id, lr.employee_id, oe.employee_code, oe.full_name AS employee_name,
         lr.leave_type, lr.other_regime_paid, lr.start_date, lr.end_date,
         lr.session, lr.total_days, lr.reason, lr.status, lr.created_at, lr.updated_at
       FROM leave_requests lr
       JOIN office_employees oe ON oe.id = lr.employee_id
       ${whereClause}
       ORDER BY lr.start_date DESC, lr.id DESC`,
    )
    .all(...params) as unknown as LeaveRequestDbRow[];

  return rows.map(mapLeaveRequestRow);
}

export function createLeaveRequest(
  db: AppDatabase,
  input: CreateLeaveRequestInput,
): LeaveRequest {
  assertValidDate(input.startDate);
  assertValidDate(input.endDate);
  if (input.startDate > input.endDate) {
    throw new Error('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
  }

  const schedule = getSettings(db).workSchedule;
  const workingDates = countWorkingDaysInRange(input.startDate, input.endDate, schedule);
  const weight = input.session === 'full' ? 1 : 0.5;
  const totalDays = workingDates.length * weight;
  const otherRegimePaid = input.leaveType === 'other_regime' && Boolean(input.otherRegimePaid);

  return db.transaction(() => {
    const raw = db.getRawDb();
    const empExists = raw
      .prepare('SELECT id FROM office_employees WHERE id = ?')
      .get(input.employeeId) as { id: number } | undefined;
    if (!empExists) {
      throw new Error(`Không tìm thấy nhân viên văn phòng #${input.employeeId}.`);
    }

    const now = new Date().toISOString();
    const result = raw
      .prepare(
        `INSERT INTO leave_requests (
           employee_id, leave_type, other_regime_paid, start_date, end_date,
           session, total_days, reason, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(
        input.employeeId,
        input.leaveType,
        otherRegimePaid ? 1 : 0,
        input.startDate,
        input.endDate,
        input.session,
        totalDays,
        input.reason ?? '',
        now,
        now,
      );

    db.markDirty();
    const created = getLeaveRequestRowById(db, Number(result.lastInsertRowid));
    if (!created) {
      throw new Error('Không thể đọc lại đơn nghỉ phép vừa tạo.');
    }
    return mapLeaveRequestRow(created);
  });
}

function getExistingAttendanceForDates(
  db: AppDatabase,
  employeeId: number,
  dates: string[],
): Map<string, AttendanceDbRow> {
  const map = new Map<string, AttendanceDbRow>();
  if (dates.length === 0) return map;

  const placeholders = dates.map(() => '?').join(', ');
  const rows = db
    .getRawDb()
    .prepare(
      `SELECT id, employee_id, work_date, code, ot_normal, ot_weekend, ot_holiday, leave_request_id, note
       FROM office_attendance_daily
       WHERE employee_id = ? AND work_date IN (${placeholders})`,
    )
    .all(employeeId, ...dates) as unknown as AttendanceDbRow[];
  for (const row of rows) {
    map.set(row.work_date, row);
  }
  return map;
}

function computeProjectedRemainingByYear(
  db: AppDatabase,
  req: LeaveRequestDbRow,
  workingDates: string[],
  existingMap: Map<string, AttendanceDbRow>,
  conflictMode: LeaveConflictStrategy,
): number {
  const targetWeight = req.session === 'full' ? 1 : 0.5;
  const deltaByYear = new Map<number, number>();

  for (const dateIso of workingDates) {
    const year = Number(dateIso.slice(0, 4));
    const existingCode = existingMap.get(dateIso)?.code ?? null;
    if (existingCode !== null && conflictMode === 'fill_empty') {
      continue;
    }
    const existingWeight = annualWeightOfCode(existingCode);
    const delta = targetWeight - existingWeight;
    deltaByYear.set(year, (deltaByYear.get(year) ?? 0) + delta);
  }

  const startYear = Number(req.start_date.slice(0, 4));
  if (deltaByYear.size === 0) {
    return computeAnnualLeaveBalanceForEmployeeYear(db, req.employee_id, startYear).remainingDays;
  }

  let minRemaining = Number.POSITIVE_INFINITY;
  for (const [year, delta] of deltaByYear.entries()) {
    const bal = computeAnnualLeaveBalanceForEmployeeYear(db, req.employee_id, year);
    const after = bal.remainingDays - delta;
    if (after < minRemaining) {
      minRemaining = after;
    }
  }
  return minRemaining;
}

export function previewLeaveApproval(db: AppDatabase, id: number): LeaveApprovalPreview {
  const req = getLeaveRequestRowById(db, id);
  if (!req) {
    throw new Error(`Không tìm thấy đơn nghỉ phép #${id}.`);
  }
  if (req.status !== 'pending') {
    throw new Error(`Đơn nghỉ phép #${id} không ở trạng thái chờ duyệt.`);
  }

  const schedule = getSettings(db).workSchedule;
  const workingDates = countWorkingDaysInRange(req.start_date, req.end_date, schedule);
  const existingMap = getExistingAttendanceForDates(db, req.employee_id, workingDates);

  const conflictDates: LeaveApprovalPreview['conflictDates'] = [];
  for (const dateIso of workingDates) {
    const existingCode = existingMap.get(dateIso)?.code ?? null;
    if (existingCode !== null) {
      conflictDates.push({ workDate: dateIso, existingCode });
    }
  }

  if (req.leave_type === 'annual') {
    const remainingAfter = computeProjectedRemainingByYear(
      db,
      req,
      workingDates,
      existingMap,
      'overwrite',
    );
    return {
      workingDates,
      conflictDates,
      remainingAfter,
      willOverdraft: remainingAfter < 0,
    };
  }

  const startYear = Number(req.start_date.slice(0, 4));
  const currentRemaining = computeAnnualLeaveBalanceForEmployeeYear(
    db,
    req.employee_id,
    startYear,
  ).remainingDays;

  return {
    workingDates,
    conflictDates,
    remainingAfter: currentRemaining,
    willOverdraft: false,
  };
}

export function approveLeaveRequest(
  db: AppDatabase,
  id: number,
  conflictMode: LeaveConflictStrategy = 'overwrite',
  allowOverdraft = false,
): LeaveRequest {
  return db.transaction(() => {
    const req = getLeaveRequestRowById(db, id);
    if (!req) {
      throw new Error(`Không tìm thấy đơn nghỉ phép #${id}.`);
    }
    if (req.status !== 'pending') {
      throw new Error(`Đơn nghỉ phép #${id} không ở trạng thái chờ duyệt.`);
    }

    const schedule = getSettings(db).workSchedule;
    const workingDates = countWorkingDaysInRange(req.start_date, req.end_date, schedule);
    const months = new Set<string>(workingDates.map((d) => d.slice(0, 7)));
    if (months.size === 0) {
      months.add(req.start_date.slice(0, 7));
    }
    for (const m of months) {
      assertOfficePeriodUnlocked(db, m);
    }

    const existingMap = getExistingAttendanceForDates(db, req.employee_id, workingDates);
    const targetCode: Exclude<OfficeAttendanceCode, null> =
      req.leave_type === 'annual'
        ? req.session === 'full'
          ? 'P'
          : 'P/2'
        : req.leave_type === 'unpaid'
          ? 'KL'
          : req.other_regime_paid === 1
            ? 'CD'
            : 'KL';

    if (req.leave_type === 'annual') {
      const remainingAfter = computeProjectedRemainingByYear(
        db,
        req,
        workingDates,
        existingMap,
        conflictMode,
      );
      if (remainingAfter < 0 && !allowOverdraft) {
        throw new Error(
          `Duyệt đơn sẽ làm quỹ phép năm bị âm (${remainingAfter} ngày). Vui lòng xác nhận cho phép ứng phép để tiếp tục.`,
        );
      }
    }

    const raw = db.getRawDb();
    const now = new Date().toISOString();
    const insertStmt = raw.prepare(
      `INSERT INTO office_attendance_daily (
         employee_id, work_date, code, ot_normal, ot_weekend, ot_holiday, leave_request_id, note, created_at, updated_at
       ) VALUES (?, ?, ?, 0, 0, 0, ?, '', ?, ?)`,
    );
    const updateStmt = raw.prepare(
      `UPDATE office_attendance_daily
       SET code = ?, leave_request_id = ?, updated_at = ?
       WHERE id = ?`,
    );

    for (const dateIso of workingDates) {
      const existing = existingMap.get(dateIso);
      if (existing) {
        if (existing.code !== null && conflictMode === 'fill_empty') {
          continue;
        }
        updateStmt.run(targetCode, id, now, existing.id);
      } else {
        insertStmt.run(req.employee_id, dateIso, targetCode, id, now, now);
      }
    }

    const weight = req.session === 'full' ? 1 : 0.5;
    raw
      .prepare(
        `UPDATE leave_requests SET status = 'approved', total_days = ?, updated_at = ? WHERE id = ?`,
      )
      .run(workingDates.length * weight, now, id);

    db.markDirty();
    const updated = getLeaveRequestRowById(db, id);
    if (!updated) {
      throw new Error(`Không thể đọc lại đơn nghỉ phép #${id} sau khi duyệt.`);
    }
    return mapLeaveRequestRow(updated);
  });
}

export function rejectLeaveRequest(db: AppDatabase, id: number): LeaveRequest {
  return db.transaction(() => {
    const req = getLeaveRequestRowById(db, id);
    if (!req) {
      throw new Error(`Không tìm thấy đơn nghỉ phép #${id}.`);
    }
    if (req.status !== 'pending') {
      throw new Error(`Đơn nghỉ phép #${id} không ở trạng thái chờ duyệt.`);
    }

    const now = new Date().toISOString();
    db.getRawDb()
      .prepare(`UPDATE leave_requests SET status = 'rejected', updated_at = ? WHERE id = ?`)
      .run(now, id);

    db.markDirty();
    const updated = getLeaveRequestRowById(db, id);
    if (!updated) {
      throw new Error(`Không thể đọc lại đơn nghỉ phép #${id}.`);
    }
    return mapLeaveRequestRow(updated);
  });
}

export function cancelLeaveRequest(db: AppDatabase, id: number): LeaveRequest {
  return db.transaction(() => {
    const req = getLeaveRequestRowById(db, id);
    if (!req) {
      throw new Error(`Không tìm thấy đơn nghỉ phép #${id}.`);
    }
    if (req.status === 'cancelled') {
      return mapLeaveRequestRow(req);
    }
    if (req.status === 'rejected') {
      throw new Error(`Đơn nghỉ phép #${id} đã bị từ chối, không thể hủy.`);
    }

    const raw = db.getRawDb();
    const now = new Date().toISOString();

    if (req.status === 'approved') {
      const linkedRows = raw
        .prepare('SELECT id, work_date FROM office_attendance_daily WHERE leave_request_id = ?')
        .all(id) as unknown as Array<{ id: number; work_date: string }>;

      const schedule = getSettings(db).workSchedule;
      const workingDates = countWorkingDaysInRange(req.start_date, req.end_date, schedule);
      const months = new Set<string>([
        ...linkedRows.map((r) => r.work_date.slice(0, 7)),
        ...workingDates.map((d) => d.slice(0, 7)),
      ]);
      if (months.size === 0) {
        months.add(req.start_date.slice(0, 7));
      }

      for (const m of months) {
        assertOfficePeriodUnlocked(db, m);
      }

      raw
        .prepare(
          `UPDATE office_attendance_daily
           SET code = NULL, leave_request_id = NULL, updated_at = ?
           WHERE leave_request_id = ?`,
        )
        .run(now, id);

      if (linkedRows.length > 0) {
        const placeholders = linkedRows.map(() => '?').join(', ');
        raw
          .prepare(
            `DELETE FROM office_attendance_daily
             WHERE id IN (${placeholders})
               AND code IS NULL
               AND ot_normal = 0
               AND ot_weekend = 0
               AND ot_holiday = 0
               AND note = ''`,
          )
          .run(...linkedRows.map((r) => r.id));
      }
    }

    raw
      .prepare(`UPDATE leave_requests SET status = 'cancelled', updated_at = ? WHERE id = ?`)
      .run(now, id);

    db.markDirty();
    const updated = getLeaveRequestRowById(db, id);
    if (!updated) {
      throw new Error(`Không thể đọc lại đơn nghỉ phép #${id} sau khi hủy.`);
    }
    return mapLeaveRequestRow(updated);
  });
}

/* ==================== PAYROLL & SNAPSHOTS ==================== */

export function saveOfficePayrollInput(
  db: AppDatabase,
  input: OfficePayrollInput,
): OfficePayrollInput {
  assertOfficePeriodUnlocked(db, input.month);

  return db.transaction(() => {
    const raw = db.getRawDb();
    const empExists = raw
      .prepare('SELECT id FROM office_employees WHERE id = ?')
      .get(input.employeeId) as { id: number } | undefined;
    if (!empExists) {
      throw new Error(`Không tìm thấy nhân viên văn phòng #${input.employeeId}.`);
    }

    const now = new Date().toISOString();
    raw
      .prepare(
        `INSERT INTO office_payroll_inputs (
           employee_id, month, kpi_percent, kpi_manual_amount, other_bonus, personal_income_tax, other_deduction, note, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(employee_id, month) DO UPDATE SET
           kpi_percent = excluded.kpi_percent,
           kpi_manual_amount = excluded.kpi_manual_amount,
           other_bonus = excluded.other_bonus,
           personal_income_tax = excluded.personal_income_tax,
           other_deduction = excluded.other_deduction,
           note = excluded.note,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.employeeId,
        input.month,
        Number(input.kpiPercent) || 0,
        input.kpiManualAmount === null || input.kpiManualAmount === undefined
          ? null
          : Number(input.kpiManualAmount),
        Number(input.otherBonus) || 0,
        Number(input.personalIncomeTax) || 0,
        Number(input.otherDeduction) || 0,
        input.note ?? '',
        now,
        now,
      );

    db.markDirty();
    const saved = raw
      .prepare(
        `SELECT id, employee_id, month, kpi_percent, kpi_manual_amount, other_bonus, personal_income_tax, other_deduction, note
         FROM office_payroll_inputs
         WHERE employee_id = ? AND month = ?`,
      )
      .get(input.employeeId, input.month) as unknown as PayrollInputDbRow;
    return mapPayrollInputRow(saved);
  });
}

export function getOfficePayrollSheet(db: AppDatabase, month: string): OfficePayrollRow[] {
  assertValidMonth(month);
  const raw = db.getRawDb();
  const settings = getSettings(db);
  const period = readPeriodOrDefault(db, month, settings.workSchedule);
  const liveCalcSettings = pickCalcSettings(settings);

  const snapshotRows = raw
    .prepare(
      `SELECT employee_id, month, input_json, rates_json, result_json, net_pay
       FROM office_payroll_snapshots
       WHERE month = ?`,
    )
    .all(month) as unknown as SnapshotDbRow[];
  const snapshotByEmp = new Map(snapshotRows.map((s) => [s.employee_id, s]));

  // When period is strictly locked, return immutable snapshots verbatim (including [] if locked empty).
  if (period.officeStatus === 'locked') {
    const rows: OfficePayrollRow[] = snapshotRows.map((snap) => {
      const frozen = JSON.parse(snap.rates_json) as OfficeRatesSnapshot;
      const input = JSON.parse(snap.input_json) as OfficePayrollInput;
      const result = JSON.parse(snap.result_json) as OfficePayrollResult;
      return {
        employee: frozen.employee,
        input,
        result,
        isFromSnapshot: true,
      };
    });
    rows.sort((a, b) => {
      const codeCmp = a.employee.employeeCode.localeCompare(b.employee.employeeCode);
      return codeCmp !== 0 ? codeCmp : a.employee.id - b.employee.id;
    });
    return rows;
  }

  // Otherwise (draft, or draft-after-unlock with frozen rates in snapshots):
  const inputRows = raw
    .prepare(
      `SELECT id, employee_id, month, kpi_percent, kpi_manual_amount, other_bonus, personal_income_tax, other_deduction, note
       FROM office_payroll_inputs
       WHERE month = ?`,
    )
    .all(month) as unknown as PayrollInputDbRow[];
  const inputByEmp = new Map(inputRows.map((r) => [r.employee_id, mapPayrollInputRow(r)]));

  const attRows = getOfficeAttendanceMonth(db, month);
  const attByEmp = new Map<number, OfficeAttendanceRow[]>();
  for (const row of attRows) {
    const list = attByEmp.get(row.employeeId) ?? [];
    list.push(row);
    attByEmp.set(row.employeeId, list);
  }

  const advanceEmpRows = raw
    .prepare(
      `SELECT DISTINCT employee_id
       FROM salary_advances
       WHERE scope = 'office' AND status = 'paid' AND period_month = ? AND employee_id IS NOT NULL`,
    )
    .all(month) as unknown as Array<{ employee_id: number }>;

  const includedIds = new Set<number>([
    ...snapshotByEmp.keys(),
    ...inputByEmp.keys(),
    ...attByEmp.keys(),
    ...advanceEmpRows.map((r) => r.employee_id),
  ]);

  const empRows = raw
    .prepare('SELECT * FROM office_employees ORDER BY employee_code ASC, id ASC')
    .all() as unknown as EmployeeDbRow[];
  const relevantEmpRows = empRows.filter(
    (e) => e.status === 'active' || e.status === 'probation' || includedIds.has(e.id),
  );
  if (relevantEmpRows.length === 0) return [];

  const allowancesMap = loadAllowancesByEmployee(
    db,
    relevantEmpRows.map((e) => e.id),
  );

  return relevantEmpRows.map((empRow) => {
    const snap = snapshotByEmp.get(empRow.id);
    const liveEmp = mapEmployeeRow(empRow, allowancesMap.get(empRow.id) ?? []);
    const input = inputByEmp.get(empRow.id) ?? defaultPayrollInput(empRow.id, month);
    const attendance = summarizeOfficeAttendance(attByEmp.get(empRow.id) ?? []);
    const totalAdvance = sumPaidOfficeAdvances(db, month, empRow.id);

    if (snap) {
      // Unlocked period with frozen snapshot rates: preserve rates_json verbatim!
      const frozen = JSON.parse(snap.rates_json) as OfficeRatesSnapshot;
      const result = calculateOfficePayroll({
        employee: frozen.employee,
        month,
        standardDays: frozen.standardDays,
        attendance,
        input,
        totalAdvance,
        settings: frozen.settings,
      });
      return {
        employee: frozen.employee,
        input,
        result,
        isFromSnapshot: true,
      };
    }

    const result = calculateOfficePayroll({
      employee: liveEmp,
      month,
      standardDays: period.officeStandardDays,
      attendance,
      input,
      totalAdvance,
      settings: liveCalcSettings,
    });
    return {
      employee: liveEmp,
      input,
      result,
      isFromSnapshot: false,
    };
  });
}

export function lockOfficePeriod(db: AppDatabase, month: string): PayrollPeriod {
  assertValidMonth(month);
  return db.transaction(() => {
    const period = getOrCreatePayrollPeriod(db, month);
    if (period.officeStatus === 'locked') {
      return period;
    }

    const raw = db.getRawDb();
    const settings = getSettings(db);
    const liveCalcSettings = pickCalcSettings(settings);

    // Load any pre-existing frozen rates_json (e.g. unlock -> fix typo -> re-lock without refresh)
    const existingSnaps = raw
      .prepare('SELECT employee_id, rates_json FROM office_payroll_snapshots WHERE month = ?')
      .all(month) as unknown as Array<{ employee_id: number; rates_json: string }>;
    const existingRatesMap = new Map(existingSnaps.map((s) => [s.employee_id, s.rates_json]));

    const sheet = getOfficePayrollSheet(db, month);
    const now = new Date().toISOString();

    const upsertSnap = raw.prepare(
      `INSERT INTO office_payroll_snapshots (
         employee_id, month, input_json, rates_json, result_json, net_pay, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(employee_id, month) DO UPDATE SET
         input_json = excluded.input_json,
         rates_json = excluded.rates_json,
         result_json = excluded.result_json,
         net_pay = excluded.net_pay,
         updated_at = excluded.updated_at`,
    );

    for (const row of sheet) {
      const existingRatesJson = existingRatesMap.get(row.employee.id);
      const ratesJson =
        existingRatesJson ??
        JSON.stringify({
          employee: row.employee,
          standardDays: period.officeStandardDays,
          settings: liveCalcSettings,
        } satisfies OfficeRatesSnapshot);

      upsertSnap.run(
        row.employee.id,
        month,
        JSON.stringify(row.input),
        ratesJson,
        JSON.stringify(row.result),
        row.result.netPay,
        now,
        now,
      );
    }

    raw
      .prepare(
        `UPDATE payroll_periods SET office_status = 'locked', locked_at = ?, updated_at = ? WHERE month = ?`,
      )
      .run(now, now, month);

    db.markDirty();
    const updated = raw
      .prepare(
        `SELECT month, office_standard_days, office_status, locked_at, created_at, updated_at
         FROM payroll_periods WHERE month = ?`,
      )
      .get(month) as unknown as PeriodDbRow;
    return mapPeriodRow(updated);
  });
}

export function unlockOfficePeriod(db: AppDatabase, month: string): PayrollPeriod {
  assertValidMonth(month);
  return db.transaction(() => {
    getOrCreatePayrollPeriod(db, month);
    const now = new Date().toISOString();

    // Intentionally KEEP office_payroll_snapshots intact so rates_json stays frozen after unlock.
    db.getRawDb()
      .prepare(
        `UPDATE payroll_periods SET office_status = 'draft', locked_at = NULL, updated_at = ? WHERE month = ?`,
      )
      .run(now, month);

    db.markDirty();
    const updated = db
      .getRawDb()
      .prepare(
        `SELECT month, office_standard_days, office_status, locked_at, created_at, updated_at
         FROM payroll_periods WHERE month = ?`,
      )
      .get(month) as unknown as PeriodDbRow;
    return mapPeriodRow(updated);
  });
}

export function refreshOfficePeriodRates(db: AppDatabase, month: string): PayrollPeriod {
  assertValidMonth(month);
  return db.transaction(() => {
    const period = getOrCreatePayrollPeriod(db, month);
    if (period.officeStatus === 'locked') {
      throw new Error(
        `Kỳ lương văn phòng tháng ${month} đang chốt. Vui lòng mở khóa trước khi cập nhật lại đơn giá.`,
      );
    }

    db.getRawDb().prepare('DELETE FROM office_payroll_snapshots WHERE month = ?').run(month);
    db.markDirty();
    return period;
  });
}
