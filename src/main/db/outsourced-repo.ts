import { listMonthDates } from '../../shared/date-utils';
import {
  calculateOutsourcedPayroll,
  calculateProjectCostSummary,
  resolveEffectiveProjectRates,
} from '../../shared/payroll-engine';
import type {
  DashboardSummary,
  DuplicateCardStrategy,
  EmployeeStatus,
  MatchStatus,
  NightMode,
  OutsourcedAttendanceMode,
  OutsourcedCalcMode,
  OutsourcedDailyRow,
  OutsourcedPayrollInput,
  OutsourcedPayrollResult,
  OutsourcedPayrollRow,
  OutsourcedShiftType,
  OutsourcedSummaryRow,
  OutsourcedWorker,
  PartnerColumnMapping,
  PartnerImportRowRaw,
  PartnerReconciliationRow,
  PeriodStatus,
  Project,
  ProjectAllowance,
  ProjectCostSummary,
  ProjectExtraCost,
  ProjectPeriodState,
  ProjectRateConfig,
  ProjectStatus,
  ReconciliationResolution,
  RoundingStep,
  WorkerProjectAssignment,
} from '../../shared/types';
import { sumPaidOutsourcedAdvances } from './advances-repo';
import type { AppDatabase } from './database';
import { getOfficePayrollSheet, listLeaveRequests } from './office-repo';
import { getSettings } from './settings-repo';

/* ==================== PUBLIC INPUT / FILTER TYPES ==================== */

export interface ProjectFilter {
  status?: ProjectStatus | 'all';
  search?: string;
}

export type SaveProjectInput = Omit<Project, 'id' | 'rateConfig'> & {
  id?: number;
};

export interface WorkerFilter {
  projectId?: number;
  status?: EmployeeStatus | 'all';
  search?: string;
}

export type SaveWorkerInput = Omit<OutsourcedWorker, 'id' | 'currentAssignment'> & {
  id?: number;
};

export interface InitialAssignmentInput {
  projectId: number;
  factoryCardCode: string;
  startDate: string;
  endDate?: string | null;
  overrideRates?: Partial<ProjectRateConfig> | null;
  overrideRatesJson?: string | null;
}

export interface TransferWorkerInput {
  workerId: number;
  fromProjectId: number;
  toProjectId: number;
  newFactoryCardCode: string;
  transferDate: string;
  overrideRatesJson?: string | null;
}

export interface ImportWorkerBatchRow {
  workerCode?: string;
  fullName: string;
  factoryCardCode: string;
  phone?: string;
  citizenId?: string;
  bankAccount?: string;
  bankName?: string;
  status?: EmployeeStatus;
  startDate?: string;
  note?: string;
  overrideRates?: Partial<ProjectRateConfig> | null;
}

export interface ImportWorkersBatchResult {
  imported: number;
  created: number;
  updated: number;
  workers: OutsourcedWorker[];
}

export interface QuickCreateWorkerInput {
  workerCode?: string;
  fullName?: string;
  factoryCardCode?: string;
  phone?: string;
  citizenId?: string;
  bankAccount?: string;
  bankName?: string;
  status?: EmployeeStatus;
  startDate?: string;
  note?: string;
}

export type SaveProjectExtraCostInput = Omit<ProjectExtraCost, 'id'> & {
  id?: number;
};

/* ==================== INTERNAL DB ROW TYPES ==================== */

interface ProjectDbRow {
  id: number;
  code: string;
  name: string;
  partner_contact: string;
  default_attendance_mode: OutsourcedAttendanceMode;
  status: ProjectStatus;
  partner_column_map_json: string | null;
  note: string;
  created_at: string;
  updated_at: string;
}

interface ProjectRateConfigDbRow {
  id: number;
  project_id: number;
  calc_mode: OutsourcedCalcMode;
  hours_per_shift: number;
  worker_day_rate: number;
  night_mode: NightMode;
  worker_night_rate: number;
  night_markup_percent: number;
  night_extra_allowance: number;
  ot_rate_normal: number;
  ot_rate_weekend: number;
  ot_rate_holiday: number;
  partner_day_rate: number | null;
  partner_night_rate: number | null;
  partner_ot_rate_normal: number | null;
  partner_ot_rate_weekend: number | null;
  partner_ot_rate_holiday: number | null;
  default_deduction: number;
  allowances_json: string;
}

interface ProjectPeriodStateDbRow {
  project_id: number;
  month: string;
  attendance_mode: OutsourcedAttendanceMode;
  status: PeriodStatus;
  locked_at: string | null;
}

interface WorkerDbRow {
  id: number;
  worker_code: string;
  full_name: string;
  phone: string;
  citizen_id: string;
  bank_account: string;
  bank_name: string;
  status: EmployeeStatus;
  note: string;
  created_at: string;
  updated_at: string;
}

interface AssignmentJoinedDbRow {
  id: number;
  worker_id: number;
  project_id: number;
  factory_card_code: string;
  start_date: string;
  end_date: string | null;
  status: 'active' | 'ended';
  override_rates_json: string | null;
  created_at: string;
  updated_at: string;
  worker_code: string;
  worker_name: string;
  project_code: string;
  project_name: string;
}

interface DailyAttendanceDbRow {
  id: number;
  worker_id: number;
  project_id: number;
  work_date: string;
  shift_type: OutsourcedShiftType;
  day_qty: number;
  night_qty: number;
  ot_normal: number;
  ot_weekend: number;
  ot_holiday: number;
  note: string;
}

interface SummaryAttendanceDbRow {
  id: number;
  worker_id: number;
  project_id: number;
  month: string;
  day_qty: number;
  night_qty: number;
  night_shift_count: number | null;
  work_days_count: number | null;
  ot_normal: number;
  ot_weekend: number;
  ot_holiday: number;
  note: string;
  worker_code?: string;
  worker_name?: string;
  factory_card_code?: string;
}

interface ReconciliationDbRow {
  id: number;
  project_id: number;
  month: string;
  match_key: string;
  worker_id: number | null;
  worker_code: string | null;
  factory_card_code: string;
  partner_name: string;
  partner_day_qty: number;
  partner_night_qty: number;
  partner_night_shift_count: number | null;
  partner_work_days_count: number | null;
  partner_ot_normal: number;
  partner_ot_weekend: number;
  partner_ot_holiday: number;
  vb_day_qty: number;
  vb_night_qty: number;
  vb_night_shift_count: number | null;
  vb_work_days_count: number | null;
  vb_ot_normal: number;
  vb_ot_weekend: number;
  vb_ot_holiday: number;
  match_status: MatchStatus;
  resolution: ReconciliationResolution;
  final_day_qty: number;
  final_night_qty: number;
  final_night_shift_count: number | null;
  final_work_days_count: number | null;
  final_ot_normal: number;
  final_ot_weekend: number;
  final_ot_holiday: number;
  needs_name_confirm: number;
  note: string;
}

interface PayrollInputDbRow {
  id: number;
  worker_id: number;
  project_id: number;
  month: string;
  other_bonus: number;
  other_deduction: number;
  note: string;
}

interface SnapshotDbRow {
  worker_id: number;
  project_id: number;
  month: string;
  input_json: string;
  rates_json: string;
  result_json: string;
  net_pay: number;
}

interface ExtraCostDbRow {
  id: number;
  project_id: number;
  month: string;
  category: string;
  description: string;
  amount: number;
  created_at: string;
  updated_at: string;
}

interface OutsourcedRatesSnapshot {
  worker: OutsourcedWorker;
  assignment: WorkerProjectAssignment;
  effectiveRates: ProjectRateConfig;
  projectRates: ProjectRateConfig;
  roundingStep: RoundingStep;
  source: 'reconciliation' | 'attendance';
}

interface VbAttendanceTotals {
  dayQty: number;
  nightQty: number;
  nightShiftCount: number | null;
  workDaysCount: number | null;
  otNormal: number;
  otWeekend: number;
  otHoliday: number;
}

/* ==================== VALIDATION & NORMALIZATION HELPERS ==================== */

const FLOAT_EPSILON = 1e-6;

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

function previousIsoDay(dateIso: string): string {
  const [y, m, d] = dateIso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  const yr = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const da = String(dt.getUTCDate()).padStart(2, '0');
  return `${yr}-${mo}-${da}`;
}

function monthBounds(month: string): { start: string; end: string } {
  const dates = listMonthDates(month);
  if (dates.length === 0) {
    throw new Error(`Kỳ lương không hợp lệ (${month}).`);
  }
  return { start: dates[0], end: dates[dates.length - 1] };
}

function nullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') {
    return null;
  }
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function finiteNumber(val: unknown, fallback = 0): number {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) < FLOAT_EPSILON;
}

export function normalizeCardCode(code: string): string {
  return (code ?? '').replace(/\u200B|\uFEFF/g, '').trim().replace(/\s+/g, ' ').toUpperCase();
}

export function normalizeVietnameseName(name: string): string {
  return (name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function defaultProjectRateConfig(projectId: number): ProjectRateConfig {
  return {
    projectId,
    calcMode: 'hourly',
    hoursPerShift: 8,
    workerDayRate: 0,
    nightMode: 'percent_markup',
    workerNightRate: 0,
    nightMarkupPercent: 30,
    nightExtraAllowance: 0,
    otRateNormal: 1.5,
    otRateWeekend: 2.0,
    otRateHoliday: 3.0,
    partnerDayRate: null,
    partnerNightRate: null,
    partnerOtRateNormal: null,
    partnerOtRateWeekend: null,
    partnerOtRateHoliday: null,
    defaultDeduction: 0,
    allowances: [],
  };
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function serializeOverrideRates(
  overrideRates?: Partial<ProjectRateConfig> | null,
  overrideRatesJson?: string | null,
): string | null {
  if (overrideRatesJson !== undefined) {
    if (overrideRatesJson === null || overrideRatesJson.trim() === '') return null;
    // Validate JSON string parses cleanly
    JSON.parse(overrideRatesJson);
    return overrideRatesJson;
  }
  if (!overrideRates) return null;
  return JSON.stringify(overrideRates);
}

/* ==================== MAPPERS ==================== */

function mapRateConfigRow(row: ProjectRateConfigDbRow): ProjectRateConfig {
  return {
    projectId: row.project_id,
    calcMode: row.calc_mode,
    hoursPerShift: row.hours_per_shift,
    workerDayRate: row.worker_day_rate,
    nightMode: row.night_mode,
    workerNightRate: row.worker_night_rate,
    nightMarkupPercent: row.night_markup_percent,
    nightExtraAllowance: row.night_extra_allowance,
    otRateNormal: row.ot_rate_normal,
    otRateWeekend: row.ot_rate_weekend,
    otRateHoliday: row.ot_rate_holiday,
    partnerDayRate: row.partner_day_rate,
    partnerNightRate: row.partner_night_rate,
    partnerOtRateNormal: row.partner_ot_rate_normal,
    partnerOtRateWeekend: row.partner_ot_rate_weekend,
    partnerOtRateHoliday: row.partner_ot_rate_holiday,
    defaultDeduction: row.default_deduction,
    allowances: parseJsonSafe<ProjectAllowance[]>(row.allowances_json, []),
  };
}

function mapProjectRow(row: ProjectDbRow, rateConfig?: ProjectRateConfig): Project {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    partnerContact: row.partner_contact,
    defaultAttendanceMode: row.default_attendance_mode,
    status: row.status,
    partnerColumnMapJson: row.partner_column_map_json,
    note: row.note,
    rateConfig,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPeriodStateRow(row: ProjectPeriodStateDbRow): ProjectPeriodState {
  return {
    projectId: row.project_id,
    month: row.month,
    attendanceMode: row.attendance_mode,
    status: row.status,
    lockedAt: row.locked_at,
  };
}

function mapWorkerRow(
  row: WorkerDbRow,
  currentAssignment?: WorkerProjectAssignment | null,
): OutsourcedWorker {
  return {
    id: row.id,
    workerCode: row.worker_code,
    fullName: row.full_name,
    phone: row.phone,
    citizenId: row.citizen_id,
    bankAccount: row.bank_account,
    bankName: row.bank_name,
    status: row.status,
    note: row.note,
    currentAssignment: currentAssignment ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAssignmentRow(row: AssignmentJoinedDbRow): WorkerProjectAssignment {
  return {
    id: row.id,
    workerId: row.worker_id,
    workerCode: row.worker_code,
    workerName: row.worker_name,
    projectId: row.project_id,
    projectCode: row.project_code,
    projectName: row.project_name,
    factoryCardCode: row.factory_card_code,
    startDate: row.start_date,
    endDate: row.end_date,
    status: row.status,
    overrideRates: parseJsonSafe<Partial<ProjectRateConfig> | null>(row.override_rates_json, null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDailyAttendanceRow(row: DailyAttendanceDbRow): OutsourcedDailyRow {
  return {
    id: row.id,
    workerId: row.worker_id,
    projectId: row.project_id,
    workDate: row.work_date,
    shiftType: row.shift_type,
    dayQty: row.day_qty,
    nightQty: row.night_qty,
    otNormal: row.ot_normal,
    otWeekend: row.ot_weekend,
    otHoliday: row.ot_holiday,
    note: row.note,
  };
}

function mapSummaryAttendanceRow(row: SummaryAttendanceDbRow): OutsourcedSummaryRow {
  return {
    id: row.id,
    workerId: row.worker_id,
    workerCode: row.worker_code,
    workerName: row.worker_name,
    factoryCardCode: row.factory_card_code,
    projectId: row.project_id,
    month: row.month,
    dayQty: row.day_qty,
    nightQty: row.night_qty,
    nightShiftCount: row.night_shift_count,
    workDaysCount: row.work_days_count,
    otNormal: row.ot_normal,
    otWeekend: row.ot_weekend,
    otHoliday: row.ot_holiday,
    note: row.note,
  };
}

function mapReconciliationRow(row: ReconciliationDbRow): PartnerReconciliationRow {
  return {
    id: row.id,
    projectId: row.project_id,
    month: row.month,
    matchKey: row.match_key,
    workerId: row.worker_id,
    workerCode: row.worker_code ?? undefined,
    factoryCardCode: row.factory_card_code,
    partnerName: row.partner_name,
    partnerDayQty: row.partner_day_qty,
    partnerNightQty: row.partner_night_qty,
    partnerNightShiftCount: row.partner_night_shift_count,
    partnerWorkDaysCount: row.partner_work_days_count,
    partnerOtNormal: row.partner_ot_normal,
    partnerOtWeekend: row.partner_ot_weekend,
    partnerOtHoliday: row.partner_ot_holiday,
    vbDayQty: row.vb_day_qty,
    vbNightQty: row.vb_night_qty,
    vbNightShiftCount: row.vb_night_shift_count,
    vbWorkDaysCount: row.vb_work_days_count,
    vbOtNormal: row.vb_ot_normal,
    vbOtWeekend: row.vb_ot_weekend,
    vbOtHoliday: row.vb_ot_holiday,
    matchStatus: row.match_status,
    resolution: row.resolution,
    finalDayQty: row.final_day_qty,
    finalNightQty: row.final_night_qty,
    finalNightShiftCount: row.final_night_shift_count,
    finalWorkDaysCount: row.final_work_days_count,
    finalOtNormal: row.final_ot_normal,
    finalOtWeekend: row.final_ot_weekend,
    finalOtHoliday: row.final_ot_holiday,
    needsNameConfirm: row.needs_name_confirm === 1,
    note: row.note,
  };
}

function mapPayrollInputRow(row: PayrollInputDbRow): OutsourcedPayrollInput {
  return {
    id: row.id,
    workerId: row.worker_id,
    projectId: row.project_id,
    month: row.month,
    otherBonus: row.other_bonus,
    otherDeduction: row.other_deduction,
    note: row.note,
  };
}

function defaultPayrollInput(
  workerId: number,
  projectId: number,
  month: string,
): OutsourcedPayrollInput {
  return {
    workerId,
    projectId,
    month,
    otherBonus: 0,
    otherDeduction: 0,
    note: '',
  };
}

function mapExtraCostRow(row: ExtraCostDbRow): ProjectExtraCost {
  return {
    id: row.id,
    projectId: row.project_id,
    month: row.month,
    category: row.category,
    description: row.description,
    amount: row.amount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/* ==================== INTERNAL GUARD / LOOKUP HELPERS ==================== */

const SELECT_ASSIGNMENT_SQL = `
  SELECT
    wpa.id,
    wpa.worker_id,
    wpa.project_id,
    wpa.factory_card_code,
    wpa.start_date,
    wpa.end_date,
    wpa.status,
    wpa.override_rates_json,
    wpa.created_at,
    wpa.updated_at,
    ow.worker_code,
    ow.full_name AS worker_name,
    p.code AS project_code,
    p.name AS project_name
  FROM worker_project_assignments wpa
  INNER JOIN outsourced_workers ow ON ow.id = wpa.worker_id
  INNER JOIN projects p ON p.id = wpa.project_id
`;

function getProjectRowById(db: AppDatabase, projectId: number): ProjectDbRow {
  const row = db
    .getRawDb()
    .prepare('SELECT * FROM projects WHERE id = ?')
    .get(projectId) as unknown as ProjectDbRow | undefined;
  if (!row) {
    throw new Error(`Không tìm thấy dự án #${projectId}.`);
  }
  return row;
}

function getWorkerRowById(db: AppDatabase, workerId: number): WorkerDbRow {
  const row = db
    .getRawDb()
    .prepare('SELECT * FROM outsourced_workers WHERE id = ?')
    .get(workerId) as unknown as WorkerDbRow | undefined;
  if (!row) {
    throw new Error(`Không tìm thấy công nhân #${workerId}.`);
  }
  return row;
}

function assertProjectPeriodUnlocked(db: AppDatabase, projectId: number, month: string): void {
  assertValidMonth(month);
  const row = db
    .getRawDb()
    .prepare('SELECT status FROM project_period_states WHERE project_id = ? AND month = ?')
    .get(projectId, month) as { status: PeriodStatus } | undefined;
  if (row?.status === 'locked') {
    throw new Error(
      `Kỳ lương dự án tháng ${month} đã chốt, không thể chỉnh sửa dữ liệu. Vui lòng mở khóa trước.`,
    );
  }
}

function getOrCreateProjectPeriodState(
  db: AppDatabase,
  projectId: number,
  month: string,
): ProjectPeriodState {
  assertValidMonth(month);
  const project = getProjectRowById(db, projectId);
  const raw = db.getRawDb();
  const existing = raw
    .prepare(
      `SELECT project_id, month, attendance_mode, status, locked_at
       FROM project_period_states
       WHERE project_id = ? AND month = ?`,
    )
    .get(projectId, month) as unknown as ProjectPeriodStateDbRow | undefined;
  if (existing) {
    return mapPeriodStateRow(existing);
  }

  const now = new Date().toISOString();
  raw
    .prepare(
      `INSERT INTO project_period_states (project_id, month, attendance_mode, status, locked_at, created_at, updated_at)
       VALUES (?, ?, ?, 'draft', NULL, ?, ?)`,
    )
    .run(projectId, month, project.default_attendance_mode, now, now);

  return {
    projectId,
    month,
    attendanceMode: project.default_attendance_mode,
    status: 'draft',
    lockedAt: null,
  };
}

function generateNextWorkerCode(db: AppDatabase): string {
  const rows = db
    .getRawDb()
    .prepare('SELECT worker_code FROM outsourced_workers')
    .all() as unknown as Array<{ worker_code: string }>;
  const existing = new Set(rows.map((r) => r.worker_code.trim().toUpperCase()));
  let maxNum = 0;
  for (const r of rows) {
    const match = /^CN(\d+)$/i.exec(r.worker_code.trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let candidateNum = maxNum + 1;
  while (existing.has(`CN${String(candidateNum).padStart(3, '0')}`)) {
    candidateNum += 1;
  }
  return `CN${String(candidateNum).padStart(3, '0')}`;
}

function loadLatestAssignmentsByWorker(
  db: AppDatabase,
  workerIds: number[],
): Map<number, WorkerProjectAssignment> {
  const map = new Map<number, WorkerProjectAssignment>();
  if (workerIds.length === 0) return map;

  const placeholders = workerIds.map(() => '?').join(', ');
  const rows = db
    .getRawDb()
    .prepare(
      `${SELECT_ASSIGNMENT_SQL}
       WHERE wpa.worker_id IN (${placeholders})
       ORDER BY
         CASE WHEN wpa.status = 'active' THEN 0 ELSE 1 END ASC,
         wpa.start_date DESC,
         wpa.id DESC`,
    )
    .all(...workerIds) as unknown as AssignmentJoinedDbRow[];

  for (const row of rows) {
    if (!map.has(row.worker_id)) {
      map.set(row.worker_id, mapAssignmentRow(row));
    }
  }
  return map;
}

function aggregateDailyAttendance(
  db: AppDatabase,
  projectId: number,
  month: string,
  calcMode: OutsourcedCalcMode,
): Map<number, VbAttendanceTotals> {
  const { start, end } = monthBounds(month);
  const rows = db
    .getRawDb()
    .prepare(
      `SELECT worker_id, shift_type, day_qty, night_qty, ot_normal, ot_weekend, ot_holiday
       FROM outsourced_attendance_daily
       WHERE project_id = ? AND work_date >= ? AND work_date <= ?`,
    )
    .all(projectId, start, end) as unknown as Array<{
    worker_id: number;
    shift_type: OutsourcedShiftType;
    day_qty: number;
    night_qty: number;
    ot_normal: number;
    ot_weekend: number;
    ot_holiday: number;
  }>;

  const map = new Map<number, VbAttendanceTotals>();
  for (const row of rows) {
    let totals = map.get(row.worker_id);
    if (!totals) {
      totals = {
        dayQty: 0,
        nightQty: 0,
        nightShiftCount: 0,
        workDaysCount: 0,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
      };
      map.set(row.worker_id, totals);
    }

    totals.dayQty += Number(row.day_qty) || 0;
    totals.nightQty += Number(row.night_qty) || 0;
    totals.otNormal += Number(row.ot_normal) || 0;
    totals.otWeekend += Number(row.ot_weekend) || 0;
    totals.otHoliday += Number(row.ot_holiday) || 0;

    if (row.shift_type !== 'off') {
      if (calcMode === 'shift') {
        totals.workDaysCount = (totals.workDaysCount ?? 0) + (Number(row.day_qty) || 0) + (Number(row.night_qty) || 0);
        totals.nightShiftCount = (totals.nightShiftCount ?? 0) + (Number(row.night_qty) || 0);
      } else {
        if ((Number(row.day_qty) || 0) > 0 || (Number(row.night_qty) || 0) > 0) {
          totals.workDaysCount = (totals.workDaysCount ?? 0) + 1;
        }
        if (row.shift_type === 'night' && (Number(row.night_qty) || 0) > 0) {
          totals.nightShiftCount = (totals.nightShiftCount ?? 0) + 1;
        }
      }
    }
  }
  return map;
}

function getEffectiveVbAttendanceMap(
  db: AppDatabase,
  projectId: number,
  month: string,
): Map<number, VbAttendanceTotals> {
  const periodState = getProjectPeriodState(db, projectId, month);
  if (periodState.attendanceMode === 'daily') {
    const rateConfig = getProjectRateConfig(db, projectId);
    return aggregateDailyAttendance(db, projectId, month, rateConfig.calcMode);
  }

  const rows = db
    .getRawDb()
    .prepare(
      `SELECT worker_id, day_qty, night_qty, night_shift_count, work_days_count, ot_normal, ot_weekend, ot_holiday
       FROM outsourced_attendance_summary
       WHERE project_id = ? AND month = ?`,
    )
    .all(projectId, month) as unknown as Array<{
    worker_id: number;
    day_qty: number;
    night_qty: number;
    night_shift_count: number | null;
    work_days_count: number | null;
    ot_normal: number;
    ot_weekend: number;
    ot_holiday: number;
  }>;

  const map = new Map<number, VbAttendanceTotals>();
  for (const row of rows) {
    map.set(row.worker_id, {
      dayQty: Number(row.day_qty) || 0,
      nightQty: Number(row.night_qty) || 0,
      nightShiftCount: row.night_shift_count,
      workDaysCount: row.work_days_count,
      otNormal: Number(row.ot_normal) || 0,
      otWeekend: Number(row.ot_weekend) || 0,
      otHoliday: Number(row.ot_holiday) || 0,
    });
  }
  return map;
}

function zeroVbTotals(): VbAttendanceTotals {
  return {
    dayQty: 0,
    nightQty: 0,
    nightShiftCount: null,
    workDaysCount: null,
    otNormal: 0,
    otWeekend: 0,
    otHoliday: 0,
  };
}

function computeMatchStatus(
  partner: {
    dayQty: number;
    nightQty: number;
    nightShiftCount: number | null;
    workDaysCount: number | null;
    otNormal: number;
    otWeekend: number;
    otHoliday: number;
  },
  vb: VbAttendanceTotals,
): MatchStatus {
  const coreMatches =
    nearlyEqual(partner.dayQty, vb.dayQty) &&
    nearlyEqual(partner.nightQty, vb.nightQty) &&
    nearlyEqual(partner.otNormal, vb.otNormal) &&
    nearlyEqual(partner.otWeekend, vb.otWeekend) &&
    nearlyEqual(partner.otHoliday, vb.otHoliday);

  if (!coreMatches) return 'mismatch';

  if (
    partner.nightShiftCount !== null &&
    vb.nightShiftCount !== null &&
    !nearlyEqual(partner.nightShiftCount, vb.nightShiftCount)
  ) {
    return 'mismatch';
  }
  if (
    partner.workDaysCount !== null &&
    vb.workDaysCount !== null &&
    !nearlyEqual(partner.workDaysCount, vb.workDaysCount)
  ) {
    return 'mismatch';
  }

  return 'matched';
}

function computeFinalQuantities(
  resolution: ReconciliationResolution,
  partner: {
    dayQty: number;
    nightQty: number;
    nightShiftCount: number | null;
    workDaysCount: number | null;
    otNormal: number;
    otWeekend: number;
    otHoliday: number;
  },
  vb: VbAttendanceTotals,
  manual?: {
    dayQty: number;
    nightQty: number;
    nightShiftCount: number | null;
    workDaysCount: number | null;
    otNormal: number;
    otWeekend: number;
    otHoliday: number;
  },
): {
  finalDayQty: number;
  finalNightQty: number;
  finalNightShiftCount: number | null;
  finalWorkDaysCount: number | null;
  finalOtNormal: number;
  finalOtWeekend: number;
  finalOtHoliday: number;
} {
  if (resolution === 'use_vb') {
    return {
      finalDayQty: vb.dayQty,
      finalNightQty: vb.nightQty,
      finalNightShiftCount: vb.nightShiftCount,
      finalWorkDaysCount: vb.workDaysCount,
      finalOtNormal: vb.otNormal,
      finalOtWeekend: vb.otWeekend,
      finalOtHoliday: vb.otHoliday,
    };
  }
  if (resolution === 'use_partner') {
    return {
      finalDayQty: partner.dayQty,
      finalNightQty: partner.nightQty,
      finalNightShiftCount: partner.nightShiftCount ?? vb.nightShiftCount,
      finalWorkDaysCount: partner.workDaysCount ?? vb.workDaysCount,
      finalOtNormal: partner.otNormal,
      finalOtWeekend: partner.otWeekend,
      finalOtHoliday: partner.otHoliday,
    };
  }
  return {
    finalDayQty: finiteNumber(manual?.dayQty, 0),
    finalNightQty: finiteNumber(manual?.nightQty, 0),
    finalNightShiftCount:
      manual?.nightShiftCount !== undefined ? manual.nightShiftCount : vb.nightShiftCount,
    finalWorkDaysCount:
      manual?.workDaysCount !== undefined ? manual.workDaysCount : vb.workDaysCount,
    finalOtNormal: finiteNumber(manual?.otNormal, 0),
    finalOtWeekend: finiteNumber(manual?.otWeekend, 0),
    finalOtHoliday: finiteNumber(manual?.otHoliday, 0),
  };
}

function getReconciliationDbRowById(db: AppDatabase, id: number): ReconciliationDbRow {
  const row = db
    .getRawDb()
    .prepare(
      `SELECT pr.*, ow.worker_code
       FROM partner_reconciliations pr
       LEFT JOIN outsourced_workers ow ON ow.id = pr.worker_id
       WHERE pr.id = ?`,
    )
    .get(id) as unknown as ReconciliationDbRow | undefined;
  if (!row) {
    throw new Error(`Không tìm thấy dòng đối chiếu #${id}.`);
  }
  return row;
}

/* ==================== PROJECTS & RATES ==================== */

export function listProjects(db: AppDatabase, filter: ProjectFilter = {}): Project[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filter.status && filter.status !== 'all') {
    conditions.push('status = ?');
    params.push(filter.status);
  }
  if (filter.search && filter.search.trim().length > 0) {
    const like = `%${filter.search.trim()}%`;
    conditions.push('(code LIKE ? OR name LIKE ? OR partner_contact LIKE ?)');
    params.push(like, like, like);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const projectRows = db
    .getRawDb()
    .prepare(`SELECT * FROM projects ${where} ORDER BY code ASC, id ASC`)
    .all(...params) as unknown as ProjectDbRow[];

  if (projectRows.length === 0) return [];

  const placeholders = projectRows.map(() => '?').join(', ');
  const rateRows = db
    .getRawDb()
    .prepare(`SELECT * FROM project_rate_configs WHERE project_id IN (${placeholders})`)
    .all(...projectRows.map((p) => p.id)) as unknown as ProjectRateConfigDbRow[];
  const rateByProject = new Map(rateRows.map((r) => [r.project_id, mapRateConfigRow(r)]));

  return projectRows.map((p) =>
    mapProjectRow(p, rateByProject.get(p.id) ?? defaultProjectRateConfig(p.id)),
  );
}

export function saveProject(db: AppDatabase, project: SaveProjectInput): Project {
  const code = project.code.trim();
  const name = project.name.trim();
  if (!code) {
    throw new Error('Mã dự án không được để trống.');
  }
  if (!name) {
    throw new Error('Tên bộ phận / dự án không được để trống.');
  }

  return db.transaction(() => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();
    let projectId: number;

    if (project.id !== undefined) {
      getProjectRowById(db, project.id);
      raw
        .prepare(
          `UPDATE projects SET
             code = ?,
             name = ?,
             partner_contact = ?,
             default_attendance_mode = ?,
             status = ?,
             partner_column_map_json = ?,
             note = ?,
             updated_at = ?
           WHERE id = ?`,
        )
        .run(
          code,
          name,
          project.partnerContact ?? '',
          project.defaultAttendanceMode,
          project.status,
          project.partnerColumnMapJson ?? null,
          project.note ?? '',
          now,
          project.id,
        );
      projectId = project.id;
    } else {
      const result = raw
        .prepare(
          `INSERT INTO projects (
             code, name, partner_contact, default_attendance_mode, status,
             partner_column_map_json, note, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          code,
          name,
          project.partnerContact ?? '',
          project.defaultAttendanceMode,
          project.status,
          project.partnerColumnMapJson ?? null,
          project.note ?? '',
          now,
          now,
        );
      projectId = Number(result.lastInsertRowid);

      // Ensure default rate config row exists for every new project
      raw
        .prepare(
          `INSERT OR IGNORE INTO project_rate_configs (
             project_id, created_at, updated_at
           ) VALUES (?, ?, ?)`,
        )
        .run(projectId, now, now);
    }

    db.markDirty();
    const savedRow = getProjectRowById(db, projectId);
    const rateConfig = getProjectRateConfig(db, projectId);
    return mapProjectRow(savedRow, rateConfig);
  });
}

export function getProjectRateConfig(db: AppDatabase, projectId: number): ProjectRateConfig {
  const row = db
    .getRawDb()
    .prepare('SELECT * FROM project_rate_configs WHERE project_id = ?')
    .get(projectId) as unknown as ProjectRateConfigDbRow | undefined;
  return row ? mapRateConfigRow(row) : defaultProjectRateConfig(projectId);
}

export function saveProjectRateConfig(
  db: AppDatabase,
  config: ProjectRateConfig,
): ProjectRateConfig {
  return db.transaction(() => {
    getProjectRowById(db, config.projectId);
    const now = new Date().toISOString();

    // Critical invariant: nullable partner rates MUST persist as NULL (not 0) when omitted/blank.
    const partnerDayRate = nullableNumber(config.partnerDayRate);
    const partnerNightRate = nullableNumber(config.partnerNightRate);
    const partnerOtRateNormal = nullableNumber(config.partnerOtRateNormal);
    const partnerOtRateWeekend = nullableNumber(config.partnerOtRateWeekend);
    const partnerOtRateHoliday = nullableNumber(config.partnerOtRateHoliday);

    const allowancesJson = JSON.stringify(Array.isArray(config.allowances) ? config.allowances : []);

    db.getRawDb()
      .prepare(
        `INSERT INTO project_rate_configs (
           project_id, calc_mode, hours_per_shift, worker_day_rate, night_mode,
           worker_night_rate, night_markup_percent, night_extra_allowance,
           ot_rate_normal, ot_rate_weekend, ot_rate_holiday,
           partner_day_rate, partner_night_rate, partner_ot_rate_normal,
           partner_ot_rate_weekend, partner_ot_rate_holiday,
           default_deduction, allowances_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET
           calc_mode = excluded.calc_mode,
           hours_per_shift = excluded.hours_per_shift,
           worker_day_rate = excluded.worker_day_rate,
           night_mode = excluded.night_mode,
           worker_night_rate = excluded.worker_night_rate,
           night_markup_percent = excluded.night_markup_percent,
           night_extra_allowance = excluded.night_extra_allowance,
           ot_rate_normal = excluded.ot_rate_normal,
           ot_rate_weekend = excluded.ot_rate_weekend,
           ot_rate_holiday = excluded.ot_rate_holiday,
           partner_day_rate = excluded.partner_day_rate,
           partner_night_rate = excluded.partner_night_rate,
           partner_ot_rate_normal = excluded.partner_ot_rate_normal,
           partner_ot_rate_weekend = excluded.partner_ot_rate_weekend,
           partner_ot_rate_holiday = excluded.partner_ot_rate_holiday,
           default_deduction = excluded.default_deduction,
           allowances_json = excluded.allowances_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        config.projectId,
        config.calcMode,
        finiteNumber(config.hoursPerShift, 8),
        finiteNumber(config.workerDayRate, 0),
        config.nightMode,
        finiteNumber(config.workerNightRate, 0),
        finiteNumber(config.nightMarkupPercent, 30),
        finiteNumber(config.nightExtraAllowance, 0),
        finiteNumber(config.otRateNormal, 1.5),
        finiteNumber(config.otRateWeekend, 2.0),
        finiteNumber(config.otRateHoliday, 3.0),
        partnerDayRate,
        partnerNightRate,
        partnerOtRateNormal,
        partnerOtRateWeekend,
        partnerOtRateHoliday,
        finiteNumber(config.defaultDeduction, 0),
        allowancesJson,
        now,
        now,
      );

    db.markDirty();
    return getProjectRateConfig(db, config.projectId);
  });
}

export function savePartnerColumnMap(
  db: AppDatabase,
  projectId: number,
  map: PartnerColumnMapping | null,
): Project {
  return db.transaction(() => {
    getProjectRowById(db, projectId);
    const now = new Date().toISOString();
    const json = map ? JSON.stringify(map) : null;
    db.getRawDb()
      .prepare('UPDATE projects SET partner_column_map_json = ?, updated_at = ? WHERE id = ?')
      .run(json, now, projectId);
    db.markDirty();
    return mapProjectRow(getProjectRowById(db, projectId), getProjectRateConfig(db, projectId));
  });
}

/* ==================== WORKERS & ASSIGNMENTS ==================== */

export function listWorkers(db: AppDatabase, filter: WorkerFilter = {}): OutsourcedWorker[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filter.status && filter.status !== 'all') {
    conditions.push('ow.status = ?');
    params.push(filter.status);
  }
  if (filter.projectId !== undefined) {
    conditions.push(
      `EXISTS (
         SELECT 1 FROM worker_project_assignments wpa_f
         WHERE wpa_f.worker_id = ow.id
           AND wpa_f.project_id = ?
           AND wpa_f.status = 'active'
       )`,
    );
    params.push(filter.projectId);
  }
  if (filter.search && filter.search.trim().length > 0) {
    const like = `%${filter.search.trim()}%`;
    conditions.push(
      `(ow.worker_code LIKE ? OR ow.full_name LIKE ? OR ow.phone LIKE ?
        OR EXISTS (
          SELECT 1 FROM worker_project_assignments wpa_s
          WHERE wpa_s.worker_id = ow.id AND wpa_s.factory_card_code LIKE ?
        ))`,
    );
    params.push(like, like, like, like);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .getRawDb()
    .prepare(`SELECT ow.* FROM outsourced_workers ow ${where} ORDER BY ow.worker_code ASC, ow.id ASC`)
    .all(...params) as unknown as WorkerDbRow[];

  if (rows.length === 0) return [];
  const assignMap = loadLatestAssignmentsByWorker(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => mapWorkerRow(r, assignMap.get(r.id) ?? null));
}

export function saveWorker(
  db: AppDatabase,
  worker: SaveWorkerInput,
  initialAssignment?: InitialAssignmentInput,
): OutsourcedWorker {
  const fullName = worker.fullName.trim();
  const workerCode = worker.workerCode.trim();
  if (!workerCode) {
    throw new Error('Mã công nhân không được để trống.');
  }
  if (!fullName) {
    throw new Error('Họ tên công nhân không được để trống.');
  }

  return db.transaction(() => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();
    let workerId: number;

    if (worker.id !== undefined) {
      getWorkerRowById(db, worker.id);
      raw
        .prepare(
          `UPDATE outsourced_workers SET
             worker_code = ?,
             full_name = ?,
             phone = ?,
             citizen_id = ?,
             bank_account = ?,
             bank_name = ?,
             status = ?,
             note = ?,
             updated_at = ?
           WHERE id = ?`,
        )
        .run(
          workerCode,
          fullName,
          worker.phone ?? '',
          worker.citizenId ?? '',
          worker.bankAccount ?? '',
          worker.bankName ?? '',
          worker.status,
          worker.note ?? '',
          now,
          worker.id,
        );
      workerId = worker.id;
    } else {
      const result = raw
        .prepare(
          `INSERT INTO outsourced_workers (
             worker_code, full_name, phone, citizen_id, bank_account, bank_name,
             status, note, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          workerCode,
          fullName,
          worker.phone ?? '',
          worker.citizenId ?? '',
          worker.bankAccount ?? '',
          worker.bankName ?? '',
          worker.status,
          worker.note ?? '',
          now,
          now,
        );
      workerId = Number(result.lastInsertRowid);
    }

    if (initialAssignment) {
      getProjectRowById(db, initialAssignment.projectId);
      assertValidDate(initialAssignment.startDate);
      const overrideJson = serializeOverrideRates(
        initialAssignment.overrideRates,
        initialAssignment.overrideRatesJson,
      );
      raw
        .prepare(
          `INSERT INTO worker_project_assignments (
             worker_id, project_id, factory_card_code, start_date, end_date,
             status, override_rates_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        )
        .run(
          workerId,
          initialAssignment.projectId,
          (initialAssignment.factoryCardCode ?? '').trim(),
          initialAssignment.startDate,
          initialAssignment.endDate ?? null,
          overrideJson,
          now,
          now,
        );
    }

    db.markDirty();
    const savedRow = getWorkerRowById(db, workerId);
    const assignMap = loadLatestAssignmentsByWorker(db, [workerId]);
    return mapWorkerRow(savedRow, assignMap.get(workerId) ?? null);
  });
}

export function transferWorkerProject(
  db: AppDatabase,
  params: TransferWorkerInput,
): WorkerProjectAssignment {
  const { workerId, fromProjectId, toProjectId, newFactoryCardCode, transferDate, overrideRatesJson } =
    params;

  if (fromProjectId === toProjectId) {
    throw new Error('Dự án chuyển đến phải khác dự án hiện tại.');
  }
  assertValidDate(transferDate);

  return db.transaction(() => {
    getWorkerRowById(db, workerId);
    getProjectRowById(db, fromProjectId);
    getProjectRowById(db, toProjectId);

    const raw = db.getRawDb();
    const now = new Date().toISOString();
    const prevDay = previousIsoDay(transferDate);

    // Close active assignment(s) in source project without deleting historical card codes or rows
    const activeOld = raw
      .prepare(
        `SELECT id, start_date FROM worker_project_assignments
         WHERE worker_id = ? AND project_id = ? AND status = 'active'`,
      )
      .all(workerId, fromProjectId) as unknown as Array<{ id: number; start_date: string }>;

    const updateOld = raw.prepare(
      `UPDATE worker_project_assignments
       SET end_date = ?, status = 'ended', updated_at = ?
       WHERE id = ?`,
    );
    for (const old of activeOld) {
      const endDate = old.start_date > prevDay ? transferDate : prevDay;
      updateOld.run(endDate, now, old.id);
    }

    const overrideJson = serializeOverrideRates(undefined, overrideRatesJson);
    const result = raw
      .prepare(
        `INSERT INTO worker_project_assignments (
           worker_id, project_id, factory_card_code, start_date, end_date,
           status, override_rates_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, NULL, 'active', ?, ?, ?)`,
      )
      .run(workerId, toProjectId, newFactoryCardCode.trim(), transferDate, overrideJson, now, now);

    db.markDirty();
    const insertedId = Number(result.lastInsertRowid);
    const joined = raw
      .prepare(`${SELECT_ASSIGNMENT_SQL} WHERE wpa.id = ?`)
      .get(insertedId) as unknown as AssignmentJoinedDbRow;
    return mapAssignmentRow(joined);
  });
}

export function listProjectRosterForMonth(
  db: AppDatabase,
  projectId: number,
  month: string,
): WorkerProjectAssignment[] {
  const { start, end } = monthBounds(month);
  const rows = db
    .getRawDb()
    .prepare(
      `${SELECT_ASSIGNMENT_SQL}
       WHERE wpa.project_id = ?
         AND wpa.start_date <= ?
         AND (wpa.end_date IS NULL OR wpa.end_date = '' OR wpa.end_date >= ?)
       ORDER BY ow.worker_code ASC, wpa.start_date DESC, wpa.id DESC`,
    )
    .all(projectId, end, start) as unknown as AssignmentJoinedDbRow[];

  return rows.map(mapAssignmentRow);
}

export function importWorkersBatch(
  db: AppDatabase,
  projectId: number,
  rows: ImportWorkerBatchRow[],
): ImportWorkersBatchResult {
  if (rows.length === 0) {
    return { imported: 0, created: 0, updated: 0, workers: [] };
  }

  return db.transaction(() => {
    getProjectRowById(db, projectId);
    const raw = db.getRawDb();
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    let created = 0;
    let updated = 0;
    const workerIds: number[] = [];

    for (const item of rows) {
      const fullName = (item.fullName ?? '').trim();
      if (!fullName) continue;

      const trimmedCode = (item.workerCode ?? '').trim();
      let existing: WorkerDbRow | undefined;
      if (trimmedCode) {
        existing = raw
          .prepare('SELECT * FROM outsourced_workers WHERE worker_code = ?')
          .get(trimmedCode) as unknown as WorkerDbRow | undefined;
      }

      let workerId: number;
      if (existing) {
        raw
          .prepare(
            `UPDATE outsourced_workers SET
               full_name = ?,
               phone = ?,
               citizen_id = ?,
               bank_account = ?,
               bank_name = ?,
               status = ?,
               note = ?,
               updated_at = ?
             WHERE id = ?`,
          )
          .run(
            fullName,
            item.phone ?? existing.phone,
            item.citizenId ?? existing.citizen_id,
            item.bankAccount ?? existing.bank_account,
            item.bankName ?? existing.bank_name,
            item.status ?? existing.status,
            item.note ?? existing.note,
            now,
            existing.id,
          );
        workerId = existing.id;
        updated += 1;
      } else {
        const finalCode = trimmedCode || generateNextWorkerCode(db);
        const res = raw
          .prepare(
            `INSERT INTO outsourced_workers (
               worker_code, full_name, phone, citizen_id, bank_account, bank_name,
               status, note, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            finalCode,
            fullName,
            item.phone ?? '',
            item.citizenId ?? '',
            item.bankAccount ?? '',
            item.bankName ?? '',
            item.status ?? 'active',
            item.note ?? '',
            now,
            now,
          );
        workerId = Number(res.lastInsertRowid);
        created += 1;
      }

      const activeAssign = raw
        .prepare(
          `SELECT id FROM worker_project_assignments
           WHERE worker_id = ? AND project_id = ? AND status = 'active'
           ORDER BY start_date DESC, id DESC LIMIT 1`,
        )
        .get(workerId, projectId) as { id: number } | undefined;

      const overrideJson =
        item.overrideRates !== undefined ? serializeOverrideRates(item.overrideRates) : undefined;

      if (activeAssign) {
        if (overrideJson !== undefined) {
          raw
            .prepare(
              `UPDATE worker_project_assignments
               SET factory_card_code = ?, override_rates_json = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run((item.factoryCardCode ?? '').trim(), overrideJson, now, activeAssign.id);
        } else {
          raw
            .prepare(
              `UPDATE worker_project_assignments
               SET factory_card_code = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run((item.factoryCardCode ?? '').trim(), now, activeAssign.id);
        }
      } else {
        raw
          .prepare(
            `INSERT INTO worker_project_assignments (
               worker_id, project_id, factory_card_code, start_date, end_date,
               status, override_rates_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, NULL, 'active', ?, ?, ?)`,
          )
          .run(
            workerId,
            projectId,
            (item.factoryCardCode ?? '').trim(),
            item.startDate ?? today,
            overrideJson ?? null,
            now,
            now,
          );
      }

      workerIds.push(workerId);
    }

    if (workerIds.length > 0) {
      db.markDirty();
    }

    const assignMap = loadLatestAssignmentsByWorker(db, workerIds);
    const workers = workerIds.map((id) => mapWorkerRow(getWorkerRowById(db, id), assignMap.get(id) ?? null));
    return { imported: workerIds.length, created, updated, workers };
  });
}

/* ==================== ATTENDANCE ==================== */

export function getProjectPeriodState(
  db: AppDatabase,
  projectId: number,
  month: string,
): ProjectPeriodState {
  assertValidMonth(month);
  const project = getProjectRowById(db, projectId);
  const row = db
    .getRawDb()
    .prepare(
      `SELECT project_id, month, attendance_mode, status, locked_at
       FROM project_period_states
       WHERE project_id = ? AND month = ?`,
    )
    .get(projectId, month) as unknown as ProjectPeriodStateDbRow | undefined;

  if (row) return mapPeriodStateRow(row);
  return {
    projectId,
    month,
    attendanceMode: project.default_attendance_mode,
    status: 'draft',
    lockedAt: null,
  };
}

export function switchProjectAttendanceMode(
  db: AppDatabase,
  projectId: number,
  month: string,
  mode: OutsourcedAttendanceMode,
  copyFromDaily: boolean,
): ProjectPeriodState {
  assertProjectPeriodUnlocked(db, projectId, month);

  return db.transaction(() => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    getOrCreateProjectPeriodState(db, projectId, month);

    if (mode === 'summary' && copyFromDaily) {
      const rateConfig = getProjectRateConfig(db, projectId);
      const totalsMap = aggregateDailyAttendance(db, projectId, month, rateConfig.calcMode);

      const upsertSummary = raw.prepare(
        `INSERT INTO outsourced_attendance_summary (
           worker_id, project_id, month, day_qty, night_qty,
           night_shift_count, work_days_count,
           ot_normal, ot_weekend, ot_holiday, note, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)
         ON CONFLICT(worker_id, project_id, month) DO UPDATE SET
           day_qty = excluded.day_qty,
           night_qty = excluded.night_qty,
           night_shift_count = excluded.night_shift_count,
           work_days_count = excluded.work_days_count,
           ot_normal = excluded.ot_normal,
           ot_weekend = excluded.ot_weekend,
           ot_holiday = excluded.ot_holiday,
           updated_at = excluded.updated_at`,
      );

      for (const [workerId, t] of totalsMap.entries()) {
        upsertSummary.run(
          workerId,
          projectId,
          month,
          t.dayQty,
          t.nightQty,
          t.nightShiftCount,
          t.workDaysCount,
          t.otNormal,
          t.otWeekend,
          t.otHoliday,
          now,
          now,
        );
      }
    }

    raw
      .prepare(
        `UPDATE project_period_states
         SET attendance_mode = ?, updated_at = ?
         WHERE project_id = ? AND month = ?`,
      )
      .run(mode, now, projectId, month);

    db.markDirty();
    return getProjectPeriodState(db, projectId, month);
  });
}

export function getProjectDailyAttendance(
  db: AppDatabase,
  projectId: number,
  month: string,
): OutsourcedDailyRow[] {
  const { start, end } = monthBounds(month);
  const rows = db
    .getRawDb()
    .prepare(
      `SELECT id, worker_id, project_id, work_date, shift_type, day_qty, night_qty,
              ot_normal, ot_weekend, ot_holiday, note
       FROM outsourced_attendance_daily
       WHERE project_id = ? AND work_date >= ? AND work_date <= ?
       ORDER BY worker_id ASC, work_date ASC`,
    )
    .all(projectId, start, end) as unknown as DailyAttendanceDbRow[];
  return rows.map(mapDailyAttendanceRow);
}

export function upsertProjectDailyAttendance(
  db: AppDatabase,
  projectId: number,
  month: string,
  rows: OutsourcedDailyRow[],
): OutsourcedDailyRow[] {
  assertProjectPeriodUnlocked(db, projectId, month);
  if (rows.length === 0) return getProjectDailyAttendance(db, projectId, month);

  return db.transaction(() => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();
    const stmt = raw.prepare(
      `INSERT INTO outsourced_attendance_daily (
         worker_id, project_id, work_date, shift_type, day_qty, night_qty,
         ot_normal, ot_weekend, ot_holiday, note, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(worker_id, project_id, work_date) DO UPDATE SET
         shift_type = excluded.shift_type,
         day_qty = excluded.day_qty,
         night_qty = excluded.night_qty,
         ot_normal = excluded.ot_normal,
         ot_weekend = excluded.ot_weekend,
         ot_holiday = excluded.ot_holiday,
         note = excluded.note,
         updated_at = excluded.updated_at`,
    );

    for (const row of rows) {
      assertValidDate(row.workDate);
      if (!row.workDate.startsWith(`${month}-`)) {
        throw new Error(`Ngày công ${row.workDate} không thuộc kỳ lương ${month}.`);
      }
      stmt.run(
        row.workerId,
        projectId,
        row.workDate,
        row.shiftType,
        finiteNumber(row.dayQty, 0),
        finiteNumber(row.nightQty, 0),
        finiteNumber(row.otNormal, 0),
        finiteNumber(row.otWeekend, 0),
        finiteNumber(row.otHoliday, 0),
        row.note ?? '',
        now,
        now,
      );
    }

    db.markDirty();
    return getProjectDailyAttendance(db, projectId, month);
  });
}

export function getProjectSummaryAttendance(
  db: AppDatabase,
  projectId: number,
  month: string,
): OutsourcedSummaryRow[] {
  const { start, end } = monthBounds(month);
  const rows = db
    .getRawDb()
    .prepare(
      `SELECT
         s.id,
         s.worker_id,
         s.project_id,
         s.month,
         s.day_qty,
         s.night_qty,
         s.night_shift_count,
         s.work_days_count,
         s.ot_normal,
         s.ot_weekend,
         s.ot_holiday,
         s.note,
         ow.worker_code,
         ow.full_name AS worker_name,
         (
           SELECT wpa.factory_card_code
           FROM worker_project_assignments wpa
           WHERE wpa.worker_id = s.worker_id
             AND wpa.project_id = s.project_id
             AND wpa.start_date <= ?
             AND (wpa.end_date IS NULL OR wpa.end_date = '' OR wpa.end_date >= ?)
           ORDER BY wpa.start_date DESC, wpa.id DESC
           LIMIT 1
         ) AS factory_card_code
       FROM outsourced_attendance_summary s
       INNER JOIN outsourced_workers ow ON ow.id = s.worker_id
       WHERE s.project_id = ? AND s.month = ?
       ORDER BY ow.worker_code ASC, s.worker_id ASC`,
    )
    .all(end, start, projectId, month) as unknown as SummaryAttendanceDbRow[];

  return rows.map(mapSummaryAttendanceRow);
}

export function upsertProjectSummaryAttendance(
  db: AppDatabase,
  projectId: number,
  month: string,
  rows: OutsourcedSummaryRow[],
): OutsourcedSummaryRow[] {
  assertProjectPeriodUnlocked(db, projectId, month);
  if (rows.length === 0) return getProjectSummaryAttendance(db, projectId, month);

  return db.transaction(() => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();
    const stmt = raw.prepare(
      `INSERT INTO outsourced_attendance_summary (
         worker_id, project_id, month, day_qty, night_qty,
         night_shift_count, work_days_count,
         ot_normal, ot_weekend, ot_holiday, note, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(worker_id, project_id, month) DO UPDATE SET
         day_qty = excluded.day_qty,
         night_qty = excluded.night_qty,
         night_shift_count = excluded.night_shift_count,
         work_days_count = excluded.work_days_count,
         ot_normal = excluded.ot_normal,
         ot_weekend = excluded.ot_weekend,
         ot_holiday = excluded.ot_holiday,
         note = excluded.note,
         updated_at = excluded.updated_at`,
    );

    for (const row of rows) {
      stmt.run(
        row.workerId,
        projectId,
        month,
        finiteNumber(row.dayQty, 0),
        finiteNumber(row.nightQty, 0),
        nullableNumber(row.nightShiftCount),
        nullableNumber(row.workDaysCount),
        finiteNumber(row.otNormal, 0),
        finiteNumber(row.otWeekend, 0),
        finiteNumber(row.otHoliday, 0),
        row.note ?? '',
        now,
        now,
      );
    }

    db.markDirty();
    return getProjectSummaryAttendance(db, projectId, month);
  });
}

/* ==================== PARTNER RECONCILIATION ==================== */

export function getPartnerReconciliations(
  db: AppDatabase,
  projectId: number,
  month: string,
): PartnerReconciliationRow[] {
  assertValidMonth(month);
  const rows = db
    .getRawDb()
    .prepare(
      `SELECT pr.*, ow.worker_code
       FROM partner_reconciliations pr
       LEFT JOIN outsourced_workers ow ON ow.id = pr.worker_id
       WHERE pr.project_id = ? AND pr.month = ?
       ORDER BY
         CASE pr.match_status
           WHEN 'mismatch' THEN 0
           WHEN 'only_partner' THEN 1
           WHEN 'only_vb' THEN 2
           ELSE 3
         END ASC,
         pr.factory_card_code ASC,
         pr.id ASC`,
    )
    .all(projectId, month) as unknown as ReconciliationDbRow[];

  return rows.map(mapReconciliationRow);
}

function mergeNullableSum(a: number | null, b: number | null): number | null {
  if (a === null && b === null) return null;
  return (a ?? 0) + (b ?? 0);
}

export function applyPartnerImportRows(
  db: AppDatabase,
  projectId: number,
  month: string,
  rows: PartnerImportRowRaw[],
  duplicatePolicy: DuplicateCardStrategy,
): PartnerReconciliationRow[] {
  assertProjectPeriodUnlocked(db, projectId, month);

  return db.transaction(() => {
    getProjectRowById(db, projectId);
    const raw = db.getRawDb();
    const now = new Date().toISOString();

    const vbAttMap = getEffectiveVbAttendanceMap(db, projectId, month);
    const roster = listProjectRosterForMonth(db, projectId, month);

    // Build lookup candidates from roster + any worker with VB attendance in this month
    const candidateByWorker = new Map<
      number,
      { workerId: number; workerName: string; factoryCardCode: string }
    >();
    for (const assign of roster) {
      if (!candidateByWorker.has(assign.workerId)) {
        candidateByWorker.set(assign.workerId, {
          workerId: assign.workerId,
          workerName: assign.workerName ?? '',
          factoryCardCode: assign.factoryCardCode ?? '',
        });
      }
    }
    for (const workerId of vbAttMap.keys()) {
      if (!candidateByWorker.has(workerId)) {
        const w = getWorkerRowById(db, workerId);
        const lastAssign = raw
          .prepare(
            `SELECT factory_card_code FROM worker_project_assignments
             WHERE worker_id = ? AND project_id = ?
             ORDER BY start_date DESC, id DESC LIMIT 1`,
          )
          .get(workerId, projectId) as { factory_card_code: string } | undefined;
        candidateByWorker.set(workerId, {
          workerId,
          workerName: w.full_name,
          factoryCardCode: lastAssign?.factory_card_code ?? '',
        });
      }
    }

    const cardMap = new Map<string, number[]>();
    const nameMap = new Map<string, number[]>();
    for (const cand of candidateByWorker.values()) {
      const normCard = normalizeCardCode(cand.factoryCardCode);
      if (normCard) {
        const list = cardMap.get(normCard) ?? [];
        list.push(cand.workerId);
        cardMap.set(normCard, list);
      }
      const normName = normalizeVietnameseName(cand.workerName);
      if (normName) {
        const list = nameMap.get(normName) ?? [];
        list.push(cand.workerId);
        nameMap.set(normName, list);
      }
    }

    // Normalize incoming rows & apply duplicate policy
    interface NormalizedPartnerEntry {
      matchKey: string;
      factoryCardCode: string;
      normCard: string;
      partnerName: string;
      dayQty: number;
      nightQty: number;
      nightShiftCount: number | null;
      workDaysCount: number | null;
      otNormal: number;
      otWeekend: number;
      otHoliday: number;
      isDuplicateExtra: boolean;
    }

    const entries: NormalizedPartnerEntry[] = [];
    if (duplicatePolicy === 'sum') {
      const groupedByCard = new Map<string, NormalizedPartnerEntry>();
      let noCardSeq = 0;
      for (const r of rows) {
        const rawCard = (r.factoryCardCode ?? '').trim();
        const normCard = normalizeCardCode(rawCard);
        const partnerName = (r.partnerName ?? '').trim();

        if (normCard) {
          const existing = groupedByCard.get(normCard);
          if (existing) {
            existing.dayQty += finiteNumber(r.dayQty, 0);
            existing.nightQty += finiteNumber(r.nightQty, 0);
            existing.nightShiftCount = mergeNullableSum(
              existing.nightShiftCount,
              nullableNumber(r.nightShiftCount),
            );
            existing.workDaysCount = mergeNullableSum(
              existing.workDaysCount,
              nullableNumber(r.workDaysCount),
            );
            existing.otNormal += finiteNumber(r.otNormal, 0);
            existing.otWeekend += finiteNumber(r.otWeekend, 0);
            existing.otHoliday += finiteNumber(r.otHoliday, 0);
            if (!existing.partnerName && partnerName) {
              existing.partnerName = partnerName;
            }
          } else {
            const entry: NormalizedPartnerEntry = {
              matchKey: `CARD:${normCard}`,
              factoryCardCode: rawCard,
              normCard,
              partnerName,
              dayQty: finiteNumber(r.dayQty, 0),
              nightQty: finiteNumber(r.nightQty, 0),
              nightShiftCount: nullableNumber(r.nightShiftCount),
              workDaysCount: nullableNumber(r.workDaysCount),
              otNormal: finiteNumber(r.otNormal, 0),
              otWeekend: finiteNumber(r.otWeekend, 0),
              otHoliday: finiteNumber(r.otHoliday, 0),
              isDuplicateExtra: false,
            };
            groupedByCard.set(normCard, entry);
            entries.push(entry);
          }
        } else {
          noCardSeq += 1;
          const normName = normalizeVietnameseName(partnerName);
          entries.push({
            matchKey: `NAME:${normName || 'UNKNOWN'}#${noCardSeq}`,
            factoryCardCode: '',
            normCard: '',
            partnerName,
            dayQty: finiteNumber(r.dayQty, 0),
            nightQty: finiteNumber(r.nightQty, 0),
            nightShiftCount: nullableNumber(r.nightShiftCount),
            workDaysCount: nullableNumber(r.workDaysCount),
            otNormal: finiteNumber(r.otNormal, 0),
            otWeekend: finiteNumber(r.otWeekend, 0),
            otHoliday: finiteNumber(r.otHoliday, 0),
            isDuplicateExtra: false,
          });
        }
      }
    } else {
      const cardCounts = new Map<string, number>();
      let noCardSeq = 0;
      for (const r of rows) {
        const rawCard = (r.factoryCardCode ?? '').trim();
        const normCard = normalizeCardCode(rawCard);
        const partnerName = (r.partnerName ?? '').trim();
        if (normCard) {
          const seq = (cardCounts.get(normCard) ?? 0) + 1;
          cardCounts.set(normCard, seq);
          entries.push({
            matchKey: `CARD:${normCard}#${seq}`,
            factoryCardCode: rawCard,
            normCard,
            partnerName,
            dayQty: finiteNumber(r.dayQty, 0),
            nightQty: finiteNumber(r.nightQty, 0),
            nightShiftCount: nullableNumber(r.nightShiftCount),
            workDaysCount: nullableNumber(r.workDaysCount),
            otNormal: finiteNumber(r.otNormal, 0),
            otWeekend: finiteNumber(r.otWeekend, 0),
            otHoliday: finiteNumber(r.otHoliday, 0),
            isDuplicateExtra: seq > 1,
          });
        } else {
          noCardSeq += 1;
          const normName = normalizeVietnameseName(partnerName);
          entries.push({
            matchKey: `NAME:${normName || 'UNKNOWN'}#${noCardSeq}`,
            factoryCardCode: '',
            normCard: '',
            partnerName,
            dayQty: finiteNumber(r.dayQty, 0),
            nightQty: finiteNumber(r.nightQty, 0),
            nightShiftCount: nullableNumber(r.nightShiftCount),
            workDaysCount: nullableNumber(r.workDaysCount),
            otNormal: finiteNumber(r.otNormal, 0),
            otWeekend: finiteNumber(r.otWeekend, 0),
            otHoliday: finiteNumber(r.otHoliday, 0),
            isDuplicateExtra: false,
          });
        }
      }
    }

    // Replace existing reconciliation rows for (projectId, month)
    raw
      .prepare('DELETE FROM partner_reconciliations WHERE project_id = ? AND month = ?')
      .run(projectId, month);

    const insertStmt = raw.prepare(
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
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const matchedWorkerIds = new Set<number>();

    for (const entry of entries) {
      let workerId: number | null = null;
      let needsNameConfirm = false;
      let note = '';

      if (entry.isDuplicateExtra) {
        // Keep duplicate rows visible as only_partner so payroll never double-pays
        needsNameConfirm = true;
        note = 'Trùng mã thẻ / chấm công trong file đối tác, vui lòng kiểm tra và gộp/ghép thủ công.';
      } else if (entry.normCard) {
        const cardMatches = cardMap.get(entry.normCard) ?? [];
        if (cardMatches.length === 1 && !matchedWorkerIds.has(cardMatches[0])) {
          workerId = cardMatches[0];
        } else if (cardMatches.length > 1) {
          needsNameConfirm = true;
          note = `Trùng mã thẻ (${cardMatches.length} công nhân), vui lòng ghép thủ công.`;
        }
      }

      if (workerId === null && !entry.isDuplicateExtra) {
        const normName = normalizeVietnameseName(entry.partnerName);
        if (normName) {
          const nameMatches = (nameMap.get(normName) ?? []).filter(
            (id) => !matchedWorkerIds.has(id),
          );
          if (nameMatches.length === 1) {
            workerId = nameMatches[0];
            needsNameConfirm = true;
            note = 'Khớp theo họ tên (không dấu), vui lòng xác nhận.';
          } else if (nameMatches.length > 1) {
            needsNameConfirm = true;
            note = `Nghi trùng tên tiếng Việt (${nameMatches.length} công nhân), vui lòng ghép thủ công.`;
          }
        }
      }

      const partnerQty = {
        dayQty: entry.dayQty,
        nightQty: entry.nightQty,
        nightShiftCount: entry.nightShiftCount,
        workDaysCount: entry.workDaysCount,
        otNormal: entry.otNormal,
        otWeekend: entry.otWeekend,
        otHoliday: entry.otHoliday,
      };

      if (workerId !== null) {
        matchedWorkerIds.add(workerId);
        const vb = vbAttMap.get(workerId) ?? zeroVbTotals();
        const matchStatus = computeMatchStatus(partnerQty, vb);
        const resolution: ReconciliationResolution = 'use_vb';
        const finals = computeFinalQuantities(resolution, partnerQty, vb);
        const displayCard =
          entry.factoryCardCode || candidateByWorker.get(workerId)?.factoryCardCode || '';

        insertStmt.run(
          projectId,
          month,
          entry.matchKey,
          workerId,
          displayCard,
          entry.partnerName || candidateByWorker.get(workerId)?.workerName || '',
          partnerQty.dayQty,
          partnerQty.nightQty,
          partnerQty.nightShiftCount,
          partnerQty.workDaysCount,
          partnerQty.otNormal,
          partnerQty.otWeekend,
          partnerQty.otHoliday,
          vb.dayQty,
          vb.nightQty,
          vb.nightShiftCount,
          vb.workDaysCount,
          vb.otNormal,
          vb.otWeekend,
          vb.otHoliday,
          matchStatus,
          resolution,
          finals.finalDayQty,
          finals.finalNightQty,
          finals.finalNightShiftCount,
          finals.finalWorkDaysCount,
          finals.finalOtNormal,
          finals.finalOtWeekend,
          finals.finalOtHoliday,
          needsNameConfirm ? 1 : 0,
          note,
          now,
          now,
        );
      } else {
        const vb = zeroVbTotals();
        const finals = computeFinalQuantities('use_partner', partnerQty, vb);
        insertStmt.run(
          projectId,
          month,
          entry.matchKey,
          null,
          entry.factoryCardCode,
          entry.partnerName,
          partnerQty.dayQty,
          partnerQty.nightQty,
          partnerQty.nightShiftCount,
          partnerQty.workDaysCount,
          partnerQty.otNormal,
          partnerQty.otWeekend,
          partnerQty.otHoliday,
          0,
          0,
          null,
          null,
          0,
          0,
          0,
          'only_partner',
          'use_partner',
          finals.finalDayQty,
          finals.finalNightQty,
          finals.finalNightShiftCount,
          finals.finalWorkDaysCount,
          finals.finalOtNormal,
          finals.finalOtWeekend,
          finals.finalOtHoliday,
          needsNameConfirm ? 1 : 0,
          note,
          now,
          now,
        );
      }
    }

    // Add only_vb rows for workers with VB attendance not present in partner file
    for (const [workerId, vb] of vbAttMap.entries()) {
      if (matchedWorkerIds.has(workerId)) continue;
      const cand = candidateByWorker.get(workerId);
      insertStmt.run(
        projectId,
        month,
        `VB:${workerId}`,
        workerId,
        cand?.factoryCardCode ?? '',
        cand?.workerName ?? '',
        0,
        0,
        null,
        null,
        0,
        0,
        0,
        vb.dayQty,
        vb.nightQty,
        vb.nightShiftCount,
        vb.workDaysCount,
        vb.otNormal,
        vb.otWeekend,
        vb.otHoliday,
        'only_vb',
        'use_vb',
        vb.dayQty,
        vb.nightQty,
        vb.nightShiftCount,
        vb.workDaysCount,
        vb.otNormal,
        vb.otWeekend,
        vb.otHoliday,
        0,
        '',
        now,
        now,
      );
    }

    db.markDirty();
    return getPartnerReconciliations(db, projectId, month);
  });
}

export function updateReconciliationRow(
  db: AppDatabase,
  row: PartnerReconciliationRow,
): PartnerReconciliationRow {
  assertProjectPeriodUnlocked(db, row.projectId, row.month);

  return db.transaction(() => {
    const raw = db.getRawDb();
    let existing: ReconciliationDbRow | undefined;
    if (row.id !== undefined) {
      existing = raw
        .prepare(
          `SELECT pr.*, ow.worker_code
           FROM partner_reconciliations pr
           LEFT JOIN outsourced_workers ow ON ow.id = pr.worker_id
           WHERE pr.id = ?`,
        )
        .get(row.id) as unknown as ReconciliationDbRow | undefined;
    } else {
      existing = raw
        .prepare(
          `SELECT pr.*, ow.worker_code
           FROM partner_reconciliations pr
           LEFT JOIN outsourced_workers ow ON ow.id = pr.worker_id
           WHERE pr.project_id = ? AND pr.month = ? AND pr.match_key = ?`,
        )
        .get(row.projectId, row.month, row.matchKey) as unknown as ReconciliationDbRow | undefined;
    }
    if (!existing) {
      throw new Error('Không tìm thấy dòng đối chiếu công cần cập nhật.');
    }

    const partnerQty = {
      dayQty: finiteNumber(row.partnerDayQty, 0),
      nightQty: finiteNumber(row.partnerNightQty, 0),
      nightShiftCount: nullableNumber(row.partnerNightShiftCount),
      workDaysCount: nullableNumber(row.partnerWorkDaysCount),
      otNormal: finiteNumber(row.partnerOtNormal, 0),
      otWeekend: finiteNumber(row.partnerOtWeekend, 0),
      otHoliday: finiteNumber(row.partnerOtHoliday, 0),
    };
    const vbQty: VbAttendanceTotals = {
      dayQty: finiteNumber(row.vbDayQty, 0),
      nightQty: finiteNumber(row.vbNightQty, 0),
      nightShiftCount: nullableNumber(row.vbNightShiftCount),
      workDaysCount: nullableNumber(row.vbWorkDaysCount),
      otNormal: finiteNumber(row.vbOtNormal, 0),
      otWeekend: finiteNumber(row.vbOtWeekend, 0),
      otHoliday: finiteNumber(row.vbOtHoliday, 0),
    };

    let matchStatus: MatchStatus = existing.match_status;
    if (existing.worker_id === null) {
      matchStatus = 'only_partner';
    } else if (existing.match_status !== 'only_vb') {
      matchStatus = computeMatchStatus(partnerQty, vbQty);
    }

    const finals = computeFinalQuantities(row.resolution, partnerQty, vbQty, {
      dayQty: row.finalDayQty,
      nightQty: row.finalNightQty,
      nightShiftCount:
        row.finalNightShiftCount !== undefined ? nullableNumber(row.finalNightShiftCount) : undefined as unknown as null,
      workDaysCount:
        row.finalWorkDaysCount !== undefined ? nullableNumber(row.finalWorkDaysCount) : undefined as unknown as null,
      otNormal: row.finalOtNormal,
      otWeekend: row.finalOtWeekend,
      otHoliday: row.finalOtHoliday,
    });

    const now = new Date().toISOString();
    raw
      .prepare(
        `UPDATE partner_reconciliations SET
           factory_card_code = ?,
           partner_name = ?,
           partner_day_qty = ?,
           partner_night_qty = ?,
           partner_night_shift_count = ?,
           partner_work_days_count = ?,
           partner_ot_normal = ?,
           partner_ot_weekend = ?,
           partner_ot_holiday = ?,
           vb_day_qty = ?,
           vb_night_qty = ?,
           vb_night_shift_count = ?,
           vb_work_days_count = ?,
           vb_ot_normal = ?,
           vb_ot_weekend = ?,
           vb_ot_holiday = ?,
           match_status = ?,
           resolution = ?,
           final_day_qty = ?,
           final_night_qty = ?,
           final_night_shift_count = ?,
           final_work_days_count = ?,
           final_ot_normal = ?,
           final_ot_weekend = ?,
           final_ot_holiday = ?,
           needs_name_confirm = ?,
           note = ?,
           updated_at = ?
         WHERE id = ?`,
      )
      .run(
        row.factoryCardCode ?? existing.factory_card_code,
        row.partnerName ?? existing.partner_name,
        partnerQty.dayQty,
        partnerQty.nightQty,
        partnerQty.nightShiftCount,
        partnerQty.workDaysCount,
        partnerQty.otNormal,
        partnerQty.otWeekend,
        partnerQty.otHoliday,
        vbQty.dayQty,
        vbQty.nightQty,
        vbQty.nightShiftCount,
        vbQty.workDaysCount,
        vbQty.otNormal,
        vbQty.otWeekend,
        vbQty.otHoliday,
        matchStatus,
        row.resolution,
        finals.finalDayQty,
        finals.finalNightQty,
        finals.finalNightShiftCount,
        finals.finalWorkDaysCount,
        finals.finalOtNormal,
        finals.finalOtWeekend,
        finals.finalOtHoliday,
        row.needsNameConfirm ? 1 : 0,
        row.note ?? '',
        now,
        existing.id,
      );

    db.markDirty();
    return mapReconciliationRow(getReconciliationDbRowById(db, existing.id));
  });
}

export function bulkResolveReconciliations(
  db: AppDatabase,
  projectId: number,
  month: string,
  mode: 'use_vb' | 'use_partner',
): PartnerReconciliationRow[] {
  assertProjectPeriodUnlocked(db, projectId, month);

  return db.transaction(() => {
    const now = new Date().toISOString();
    if (mode === 'use_vb') {
      db.getRawDb()
        .prepare(
          `UPDATE partner_reconciliations SET
             resolution = 'use_vb',
             final_day_qty = vb_day_qty,
             final_night_qty = vb_night_qty,
             final_night_shift_count = vb_night_shift_count,
             final_work_days_count = vb_work_days_count,
             final_ot_normal = vb_ot_normal,
             final_ot_weekend = vb_ot_weekend,
             final_ot_holiday = vb_ot_holiday,
             updated_at = ?
           WHERE project_id = ? AND month = ? AND worker_id IS NOT NULL`,
        )
        .run(now, projectId, month);
    } else {
      db.getRawDb()
        .prepare(
          `UPDATE partner_reconciliations SET
             resolution = 'use_partner',
             final_day_qty = partner_day_qty,
             final_night_qty = partner_night_qty,
             final_night_shift_count = COALESCE(partner_night_shift_count, vb_night_shift_count),
             final_work_days_count = COALESCE(partner_work_days_count, vb_work_days_count),
             final_ot_normal = partner_ot_normal,
             final_ot_weekend = partner_ot_weekend,
             final_ot_holiday = partner_ot_holiday,
             updated_at = ?
           WHERE project_id = ? AND month = ? AND worker_id IS NOT NULL AND match_status != 'only_vb'`,
        )
        .run(now, projectId, month);
    }

    db.markDirty();
    return getPartnerReconciliations(db, projectId, month);
  });
}

export function linkPartnerRowToWorker(
  db: AppDatabase,
  reconciliationId: number,
  workerId: number,
): PartnerReconciliationRow {
  return db.transaction(() => {
    const existing = getReconciliationDbRowById(db, reconciliationId);
    assertProjectPeriodUnlocked(db, existing.project_id, existing.month);
    getWorkerRowById(db, workerId);

    const raw = db.getRawDb();
    const now = new Date().toISOString();

    // Ensure worker has an assignment on this project (fill blank card code if provided)
    const assign = raw
      .prepare(
        `SELECT id, factory_card_code FROM worker_project_assignments
         WHERE worker_id = ? AND project_id = ?
         ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC, start_date DESC, id DESC
         LIMIT 1`,
      )
      .get(workerId, existing.project_id) as { id: number; factory_card_code: string } | undefined;

    if (!assign) {
      raw
        .prepare(
          `INSERT INTO worker_project_assignments (
             worker_id, project_id, factory_card_code, start_date, end_date,
             status, override_rates_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, NULL, 'active', NULL, ?, ?)`,
        )
        .run(workerId, existing.project_id, existing.factory_card_code.trim(), `${existing.month}-01`, now, now);
    } else if (!assign.factory_card_code && existing.factory_card_code.trim()) {
      raw
        .prepare(
          'UPDATE worker_project_assignments SET factory_card_code = ?, updated_at = ? WHERE id = ?',
        )
        .run(existing.factory_card_code.trim(), now, assign.id);
    }

    // Reject linking onto a worker who already has a non-only_vb partner reconciliation row in this period
    const conflictRow = raw
      .prepare(
        `SELECT id FROM partner_reconciliations
         WHERE project_id = ? AND month = ? AND worker_id = ? AND id != ? AND match_status != 'only_vb'
         LIMIT 1`,
      )
      .get(existing.project_id, existing.month, workerId, reconciliationId) as { id: number } | undefined;
    if (conflictRow) {
      throw new Error(
        `Công nhân #${workerId} đã có dòng đối chiếu đối tác khác trong tháng ${existing.month}. Vui lòng gộp hoặc chỉnh sửa dòng hiện có thay vì ghép đè.`,
      );
    }

    // Remove only_vb placeholder row for this worker so they aren't duplicated
    raw
      .prepare(
        `DELETE FROM partner_reconciliations
         WHERE project_id = ? AND month = ? AND worker_id = ? AND id != ? AND match_status = 'only_vb'`,
      )
      .run(existing.project_id, existing.month, workerId, reconciliationId);

    const vb =
      getEffectiveVbAttendanceMap(db, existing.project_id, existing.month).get(workerId) ??
      zeroVbTotals();
    const partnerQty = {
      dayQty: existing.partner_day_qty,
      nightQty: existing.partner_night_qty,
      nightShiftCount: existing.partner_night_shift_count,
      workDaysCount: existing.partner_work_days_count,
      otNormal: existing.partner_ot_normal,
      otWeekend: existing.partner_ot_weekend,
      otHoliday: existing.partner_ot_holiday,
    };

    const matchStatus = computeMatchStatus(partnerQty, vb);
    const resolution: ReconciliationResolution = existing.resolution;
    const finals = computeFinalQuantities(resolution, partnerQty, vb);

    raw
      .prepare(
        `UPDATE partner_reconciliations SET
           worker_id = ?,
           vb_day_qty = ?,
           vb_night_qty = ?,
           vb_night_shift_count = ?,
           vb_work_days_count = ?,
           vb_ot_normal = ?,
           vb_ot_weekend = ?,
           vb_ot_holiday = ?,
           match_status = ?,
           final_day_qty = ?,
           final_night_qty = ?,
           final_night_shift_count = ?,
           final_work_days_count = ?,
           final_ot_normal = ?,
           final_ot_weekend = ?,
           final_ot_holiday = ?,
           needs_name_confirm = 0,
           updated_at = ?
         WHERE id = ?`,
      )
      .run(
        workerId,
        vb.dayQty,
        vb.nightQty,
        vb.nightShiftCount,
        vb.workDaysCount,
        vb.otNormal,
        vb.otWeekend,
        vb.otHoliday,
        matchStatus,
        finals.finalDayQty,
        finals.finalNightQty,
        finals.finalNightShiftCount,
        finals.finalWorkDaysCount,
        finals.finalOtNormal,
        finals.finalOtWeekend,
        finals.finalOtHoliday,
        now,
        reconciliationId,
      );

    db.markDirty();
    return mapReconciliationRow(getReconciliationDbRowById(db, reconciliationId));
  });
}

export function quickCreateWorkerFromPartnerRow(
  db: AppDatabase,
  reconciliationId: number,
  workerInput: QuickCreateWorkerInput = {},
): PartnerReconciliationRow {
  return db.transaction(() => {
    const existing = getReconciliationDbRowById(db, reconciliationId);
    assertProjectPeriodUnlocked(db, existing.project_id, existing.month);
    if (existing.worker_id !== null) {
      throw new Error(
        `Dòng đối chiếu #${reconciliationId} đã được gắn với công nhân #${existing.worker_id}, không thể tạo nhanh hồ sơ mới.`,
      );
    }

    const raw = db.getRawDb();
    const now = new Date().toISOString();
    const workerCode = (workerInput.workerCode ?? '').trim() || generateNextWorkerCode(db);
    const fullName = (workerInput.fullName ?? existing.partner_name).trim();
    if (!fullName) {
      throw new Error('Họ tên công nhân không được để trống.');
    }
    const cardCode = (workerInput.factoryCardCode ?? existing.factory_card_code).trim();
    const startDate = workerInput.startDate ?? `${existing.month}-01`;

    const res = raw
      .prepare(
        `INSERT INTO outsourced_workers (
           worker_code, full_name, phone, citizen_id, bank_account, bank_name,
           status, note, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        workerCode,
        fullName,
        workerInput.phone ?? '',
        workerInput.citizenId ?? '',
        workerInput.bankAccount ?? '',
        workerInput.bankName ?? '',
        workerInput.status ?? 'active',
        workerInput.note ?? '',
        now,
        now,
      );
    const workerId = Number(res.lastInsertRowid);

    raw
      .prepare(
        `INSERT INTO worker_project_assignments (
           worker_id, project_id, factory_card_code, start_date, end_date,
           status, override_rates_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, NULL, 'active', NULL, ?, ?)`,
      )
      .run(workerId, existing.project_id, cardCode, startDate, now, now);

    const partnerQty = {
      dayQty: existing.partner_day_qty,
      nightQty: existing.partner_night_qty,
      nightShiftCount: existing.partner_night_shift_count,
      workDaysCount: existing.partner_work_days_count,
      otNormal: existing.partner_ot_normal,
      otWeekend: existing.partner_ot_weekend,
      otHoliday: existing.partner_ot_holiday,
    };
    const matchStatus = computeMatchStatus(partnerQty, zeroVbTotals());
    const finals = computeFinalQuantities('use_partner', partnerQty, zeroVbTotals());

    raw
      .prepare(
        `UPDATE partner_reconciliations SET
           worker_id = ?,
           factory_card_code = ?,
           match_status = ?,
           resolution = 'use_partner',
           final_day_qty = ?,
           final_night_qty = ?,
           final_night_shift_count = ?,
           final_work_days_count = ?,
           final_ot_normal = ?,
           final_ot_weekend = ?,
           final_ot_holiday = ?,
           needs_name_confirm = 0,
           updated_at = ?
         WHERE id = ?`,
      )
      .run(
        workerId,
        cardCode,
        matchStatus,
        finals.finalDayQty,
        finals.finalNightQty,
        finals.finalNightShiftCount,
        finals.finalWorkDaysCount,
        finals.finalOtNormal,
        finals.finalOtWeekend,
        finals.finalOtHoliday,
        now,
        reconciliationId,
      );

    db.markDirty();
    return mapReconciliationRow(getReconciliationDbRowById(db, reconciliationId));
  });
}

/* ==================== PAYROLL, SNAPSHOTS & EXTRA COSTS ==================== */

export function saveOutsourcedPayrollInput(
  db: AppDatabase,
  input: OutsourcedPayrollInput,
): OutsourcedPayrollInput {
  assertProjectPeriodUnlocked(db, input.projectId, input.month);

  return db.transaction(() => {
    getWorkerRowById(db, input.workerId);
    getProjectRowById(db, input.projectId);

    const now = new Date().toISOString();
    db.getRawDb()
      .prepare(
        `INSERT INTO outsourced_payroll_inputs (
           worker_id, project_id, month, other_bonus, other_deduction, note, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(worker_id, project_id, month) DO UPDATE SET
           other_bonus = excluded.other_bonus,
           other_deduction = excluded.other_deduction,
           note = excluded.note,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.workerId,
        input.projectId,
        input.month,
        finiteNumber(input.otherBonus, 0),
        finiteNumber(input.otherDeduction, 0),
        input.note ?? '',
        now,
        now,
      );

    db.markDirty();
    const saved = db
      .getRawDb()
      .prepare(
        `SELECT id, worker_id, project_id, month, other_bonus, other_deduction, note
         FROM outsourced_payroll_inputs
         WHERE worker_id = ? AND project_id = ? AND month = ?`,
      )
      .get(input.workerId, input.projectId, input.month) as unknown as PayrollInputDbRow;
    return mapPayrollInputRow(saved);
  });
}

export function getProjectPayrollSheet(
  db: AppDatabase,
  projectId: number,
  month: string,
): OutsourcedPayrollRow[] {
  assertValidMonth(month);
  const projectRow = getProjectRowById(db, projectId);
  const raw = db.getRawDb();
  const settings = getSettings(db);
  const periodState = getProjectPeriodState(db, projectId, month);
  const liveProjectRates = getProjectRateConfig(db, projectId);

  const snapshotRows = raw
    .prepare(
      `SELECT worker_id, project_id, month, input_json, rates_json, result_json, net_pay
       FROM outsourced_payroll_snapshots
       WHERE project_id = ? AND month = ?`,
    )
    .all(projectId, month) as unknown as SnapshotDbRow[];
  const snapshotByWorker = new Map(snapshotRows.map((s) => [s.worker_id, s]));

  // Critical invariant: locked period ALWAYS returns exact snapshot set (even []), never leaking new workers.
  if (periodState.status === 'locked') {
    const rows: OutsourcedPayrollRow[] = snapshotRows.map((snap) => {
      const frozen = JSON.parse(snap.rates_json) as OutsourcedRatesSnapshot;
      const input = JSON.parse(snap.input_json) as OutsourcedPayrollInput;
      const result = JSON.parse(snap.result_json) as OutsourcedPayrollResult;
      return {
        worker: frozen.worker,
        assignment: frozen.assignment,
        effectiveRates: frozen.effectiveRates,
        input,
        result,
        source: frozen.source,
        isFromSnapshot: true,
      };
    });
    rows.sort((a, b) => {
      const codeCmp = a.worker.workerCode.localeCompare(b.worker.workerCode);
      return codeCmp !== 0 ? codeCmp : a.worker.id - b.worker.id;
    });
    return rows;
  }

  // Draft (or unlocked with frozen rates in snapshots):
  const roster = listProjectRosterForMonth(db, projectId, month);
  const assignmentByWorker = new Map<number, WorkerProjectAssignment>();
  for (const assign of roster) {
    if (!assignmentByWorker.has(assign.workerId)) {
      assignmentByWorker.set(assign.workerId, assign);
    }
  }

  const reconRows = getPartnerReconciliations(db, projectId, month);
  const reconByWorker = new Map<number, PartnerReconciliationRow>();
  for (const recon of reconRows) {
    // Critical invariant: only_partner rows (workerId === null) are excluded from payroll chi trả
    if (recon.workerId !== null && !reconByWorker.has(recon.workerId)) {
      reconByWorker.set(recon.workerId, recon);
    }
  }

  const vbAttMap = getEffectiveVbAttendanceMap(db, projectId, month);

  const inputRows = raw
    .prepare(
      `SELECT id, worker_id, project_id, month, other_bonus, other_deduction, note
       FROM outsourced_payroll_inputs
       WHERE project_id = ? AND month = ?`,
    )
    .all(projectId, month) as unknown as PayrollInputDbRow[];
  const inputByWorker = new Map(inputRows.map((r) => [r.worker_id, mapPayrollInputRow(r)]));

  const advanceWorkers = raw
    .prepare(
      `SELECT DISTINCT worker_id
       FROM salary_advances
       WHERE scope = 'outsourced' AND status = 'paid' AND project_id = ? AND period_month = ? AND worker_id IS NOT NULL`,
    )
    .all(projectId, month) as unknown as Array<{ worker_id: number }>;

  const includedWorkerIds = new Set<number>([
    ...snapshotByWorker.keys(),
    ...assignmentByWorker.keys(),
    ...reconByWorker.keys(),
    ...vbAttMap.keys(),
    ...inputByWorker.keys(),
    ...advanceWorkers.map((r) => r.worker_id),
  ]);

  if (includedWorkerIds.size === 0) return [];

  const resultRows: OutsourcedPayrollRow[] = [];

  for (const workerId of includedWorkerIds) {
    const snap = snapshotByWorker.get(workerId);
    const frozen = snap ? (JSON.parse(snap.rates_json) as OutsourcedRatesSnapshot) : null;

    const workerRow = raw
      .prepare('SELECT * FROM outsourced_workers WHERE id = ?')
      .get(workerId) as unknown as WorkerDbRow | undefined;

    let assignment = assignmentByWorker.get(workerId);
    if (!assignment) {
      const latestRow = raw
        .prepare(
          `${SELECT_ASSIGNMENT_SQL}
           WHERE wpa.worker_id = ? AND wpa.project_id = ?
           ORDER BY wpa.start_date DESC, wpa.id DESC LIMIT 1`,
        )
        .get(workerId, projectId) as unknown as AssignmentJoinedDbRow | undefined;
      if (latestRow) {
        assignment = mapAssignmentRow(latestRow);
      } else if (frozen) {
        assignment = frozen.assignment;
      } else {
        assignment = {
          id: 0,
          workerId,
          workerCode: workerRow?.worker_code,
          workerName: workerRow?.full_name,
          projectId,
          projectCode: projectRow.code,
          projectName: projectRow.name,
          factoryCardCode: '',
          startDate: `${month}-01`,
          endDate: null,
          status: 'active',
          overrideRates: null,
        };
      }
    }

    const liveWorker = workerRow ? mapWorkerRow(workerRow, assignment) : frozen!.worker;
    const input = inputByWorker.get(workerId) ?? defaultPayrollInput(workerId, projectId, month);
    const recon = reconByWorker.get(workerId);
    const vbAtt = vbAttMap.get(workerId) ?? zeroVbTotals();

    const source: 'reconciliation' | 'attendance' = recon ? 'reconciliation' : 'attendance';
    const dayQty = recon ? recon.finalDayQty : vbAtt.dayQty;
    const nightQty = recon ? recon.finalNightQty : vbAtt.nightQty;
    const nightShiftCount = recon
      ? (recon.finalNightShiftCount ?? vbAtt.nightShiftCount)
      : vbAtt.nightShiftCount;
    const workDaysCount = recon
      ? (recon.finalWorkDaysCount ?? vbAtt.workDaysCount)
      : vbAtt.workDaysCount;
    const otNormal = recon ? recon.finalOtNormal : vbAtt.otNormal;
    const otWeekend = recon ? recon.finalOtWeekend : vbAtt.otWeekend;
    const otHoliday = recon ? recon.finalOtHoliday : vbAtt.otHoliday;

    // Critical invariant: advances strictly scoped to (month, workerId, projectId) -> no double deduction
    const totalAdvance = sumPaidOutsourcedAdvances(db, month, workerId, projectId);

    if (frozen) {
      // Unlocked period with frozen snapshot rates: preserve frozen rates_json until explicit refresh!
      const result = calculateOutsourcedPayroll({
        workerId,
        projectId,
        month,
        rates: frozen.effectiveRates,
        dayQty,
        nightQty,
        nightShiftCount,
        workDaysCount,
        otNormal,
        otWeekend,
        otHoliday,
        otherBonus: input.otherBonus,
        otherDeduction: input.otherDeduction,
        totalAdvance,
        roundingStep: frozen.roundingStep,
        note: input.note,
      });
      resultRows.push({
        worker: frozen.worker,
        assignment: frozen.assignment,
        effectiveRates: frozen.effectiveRates,
        input,
        result,
        source,
        isFromSnapshot: true,
      });
    } else {
      const effectiveRates = resolveEffectiveProjectRates(
        liveProjectRates,
        assignment.overrideRates,
      );
      const result = calculateOutsourcedPayroll({
        workerId,
        projectId,
        month,
        rates: effectiveRates,
        dayQty,
        nightQty,
        nightShiftCount,
        workDaysCount,
        otNormal,
        otWeekend,
        otHoliday,
        otherBonus: input.otherBonus,
        otherDeduction: input.otherDeduction,
        totalAdvance,
        roundingStep: settings.roundingStep,
        note: input.note,
      });
      resultRows.push({
        worker: liveWorker,
        assignment,
        effectiveRates,
        input,
        result,
        source,
        isFromSnapshot: false,
      });
    }
  }

  resultRows.sort((a, b) => {
    const codeCmp = a.worker.workerCode.localeCompare(b.worker.workerCode);
    return codeCmp !== 0 ? codeCmp : a.worker.id - b.worker.id;
  });

  return resultRows;
}

export function lockProjectPeriod(
  db: AppDatabase,
  projectId: number,
  month: string,
): ProjectPeriodState {
  assertValidMonth(month);
  return db.transaction(() => {
    const state = getOrCreateProjectPeriodState(db, projectId, month);
    if (state.status === 'locked') {
      return state;
    }

    const raw = db.getRawDb();
    const settings = getSettings(db);
    const liveProjectRates = getProjectRateConfig(db, projectId);

    // Preserve any pre-existing frozen rates_json (e.g. unlock -> fix typo -> re-lock without refresh)
    const existingSnaps = raw
      .prepare(
        `SELECT worker_id, rates_json FROM outsourced_payroll_snapshots
         WHERE project_id = ? AND month = ?
         ORDER BY created_at ASC, worker_id ASC`,
      )
      .all(projectId, month) as unknown as Array<{ worker_id: number; rates_json: string }>;
    const existingRatesMap = new Map(existingSnaps.map((s) => [s.worker_id, s.rates_json]));

    let frozenProjectRates: ProjectRateConfig | null = null;
    let frozenRoundingStep: RoundingStep | null = null;
    if (existingSnaps.length > 0) {
      const firstFrozen = parseJsonSafe<Partial<OutsourcedRatesSnapshot>>(
        existingSnaps[0].rates_json,
        {},
      );
      frozenProjectRates = firstFrozen.projectRates ?? null;
      frozenRoundingStep = firstFrozen.roundingStep ?? null;
    }

    const sheet = getProjectPayrollSheet(db, projectId, month);
    const now = new Date().toISOString();

    const upsertSnap = raw.prepare(
      `INSERT INTO outsourced_payroll_snapshots (
         worker_id, project_id, month, input_json, rates_json, result_json, net_pay, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(worker_id, project_id, month) DO UPDATE SET
         input_json = excluded.input_json,
         rates_json = excluded.rates_json,
         result_json = excluded.result_json,
         net_pay = excluded.net_pay,
         updated_at = excluded.updated_at`,
    );

    for (const row of sheet) {
      const existingRatesJson = existingRatesMap.get(row.worker.id);
      const ratesJson =
        existingRatesJson ??
        JSON.stringify({
          worker: row.worker,
          assignment: row.assignment,
          effectiveRates: row.effectiveRates,
          projectRates: frozenProjectRates ?? liveProjectRates,
          roundingStep: frozenRoundingStep ?? settings.roundingStep,
          source: row.source,
        } satisfies OutsourcedRatesSnapshot);

      upsertSnap.run(
        row.worker.id,
        projectId,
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
        `UPDATE project_period_states
         SET status = 'locked', locked_at = ?, updated_at = ?
         WHERE project_id = ? AND month = ?`,
      )
      .run(now, now, projectId, month);

    db.markDirty();
    return getProjectPeriodState(db, projectId, month);
  });
}

export function unlockProjectPeriod(
  db: AppDatabase,
  projectId: number,
  month: string,
): ProjectPeriodState {
  assertValidMonth(month);
  return db.transaction(() => {
    getOrCreateProjectPeriodState(db, projectId, month);
    const now = new Date().toISOString();

    // Intentionally KEEP outsourced_payroll_snapshots intact so rates_json stays frozen after unlock.
    db.getRawDb()
      .prepare(
        `UPDATE project_period_states
         SET status = 'draft', locked_at = NULL, updated_at = ?
         WHERE project_id = ? AND month = ?`,
      )
      .run(now, projectId, month);

    db.markDirty();
    return getProjectPeriodState(db, projectId, month);
  });
}

export function refreshProjectPeriodRates(
  db: AppDatabase,
  projectId: number,
  month: string,
): ProjectPeriodState {
  assertValidMonth(month);
  return db.transaction(() => {
    const state = getOrCreateProjectPeriodState(db, projectId, month);
    if (state.status === 'locked') {
      throw new Error(
        `Kỳ lương dự án tháng ${month} đang chốt. Vui lòng mở khóa trước khi cập nhật lại đơn giá.`,
      );
    }

    db.getRawDb()
      .prepare('DELETE FROM outsourced_payroll_snapshots WHERE project_id = ? AND month = ?')
      .run(projectId, month);

    db.markDirty();
    return state;
  });
}

export function listProjectExtraCosts(
  db: AppDatabase,
  projectId: number,
  month: string,
): ProjectExtraCost[] {
  assertValidMonth(month);
  const rows = db
    .getRawDb()
    .prepare(
      `SELECT id, project_id, month, category, description, amount, created_at, updated_at
       FROM project_extra_costs
       WHERE project_id = ? AND month = ?
       ORDER BY id ASC`,
    )
    .all(projectId, month) as unknown as ExtraCostDbRow[];
  return rows.map(mapExtraCostRow);
}

export function saveProjectExtraCost(
  db: AppDatabase,
  cost: SaveProjectExtraCostInput,
): ProjectExtraCost {
  return db.transaction(() => {
    const raw = db.getRawDb();
    const now = new Date().toISOString();
    let costId: number;

    if (cost.id !== undefined) {
      const existing = raw
        .prepare('SELECT id, project_id, month FROM project_extra_costs WHERE id = ?')
        .get(cost.id) as { id: number; project_id: number; month: string } | undefined;
      if (!existing) {
        throw new Error(`Không tìm thấy chi phí phát sinh #${cost.id}.`);
      }
      assertProjectPeriodUnlocked(db, existing.project_id, existing.month);
      if (cost.projectId !== existing.project_id || cost.month !== existing.month) {
        assertProjectPeriodUnlocked(db, cost.projectId, cost.month);
      }
      getProjectRowById(db, cost.projectId);
      raw
        .prepare(
          `UPDATE project_extra_costs SET
             category = ?,
             description = ?,
             amount = ?,
             updated_at = ?
           WHERE id = ?`,
        )
        .run(cost.category ?? '', cost.description ?? '', finiteNumber(cost.amount, 0), now, cost.id);
      costId = cost.id;
    } else {
      assertProjectPeriodUnlocked(db, cost.projectId, cost.month);
      getProjectRowById(db, cost.projectId);
      const res = raw
        .prepare(
          `INSERT INTO project_extra_costs (
             project_id, month, category, description, amount, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          cost.projectId,
          cost.month,
          cost.category ?? '',
          cost.description ?? '',
          finiteNumber(cost.amount, 0),
          now,
          now,
        );
      costId = Number(res.lastInsertRowid);
    }

    db.markDirty();
    const saved = raw
      .prepare('SELECT * FROM project_extra_costs WHERE id = ?')
      .get(costId) as unknown as ExtraCostDbRow;
    return mapExtraCostRow(saved);
  });
}

export function deleteProjectExtraCost(db: AppDatabase, id: number): { ok: boolean } {
  return db.transaction(() => {
    const raw = db.getRawDb();
    const existing = raw
      .prepare('SELECT id, project_id, month FROM project_extra_costs WHERE id = ?')
      .get(id) as { id: number; project_id: number; month: string } | undefined;
    if (!existing) {
      throw new Error(`Không tìm thấy chi phí phát sinh #${id}.`);
    }
    assertProjectPeriodUnlocked(db, existing.project_id, existing.month);
    raw.prepare('DELETE FROM project_extra_costs WHERE id = ?').run(id);
    db.markDirty();
    return { ok: true };
  });
}

export function getProjectCostSummary(
  db: AppDatabase,
  projectId: number,
  month: string,
): ProjectCostSummary {
  assertValidMonth(month);
  const sheet = getProjectPayrollSheet(db, projectId, month);
  const extraCosts = listProjectExtraCosts(db, projectId, month);
  const settings = getSettings(db);

  // Use frozen projectRates from snapshot deterministically if period has frozen rates
  const anySnap = db
    .getRawDb()
    .prepare(
      `SELECT rates_json FROM outsourced_payroll_snapshots
       WHERE project_id = ? AND month = ?
       ORDER BY created_at ASC, worker_id ASC
       LIMIT 1`,
    )
    .get(projectId, month) as { rates_json: string } | undefined;

  let projectRates: ProjectRateConfig;
  let roundingStep: RoundingStep = settings.roundingStep;
  if (anySnap) {
    const frozen = parseJsonSafe<Partial<OutsourcedRatesSnapshot>>(anySnap.rates_json, {});
    projectRates = frozen.projectRates ?? getProjectRateConfig(db, projectId);
    if (frozen.roundingStep) roundingStep = frozen.roundingStep;
  } else {
    projectRates = getProjectRateConfig(db, projectId);
  }

  return calculateProjectCostSummary({
    projectId,
    month,
    rates: projectRates,
    workerRows: sheet.map((row) => ({
      grossPay: row.result.grossPay,
      totalAllowances: row.result.totalAllowances,
      otherBonus: row.result.otherBonus,
      totalAdvance: row.result.totalAdvance,
      netPay: row.result.netPay,
      dayQty: row.result.dayQty,
      nightQty: row.result.nightQty,
      otNormal: row.result.otNormal,
      otWeekend: row.result.otWeekend,
      otHoliday: row.result.otHoliday,
    })),
    extraCosts,
    roundingStep,
  });
}

/* ==================== DASHBOARD SUMMARY ==================== */

export function getDashboardSummary(db: AppDatabase, month: string): DashboardSummary {
  assertValidMonth(month);
  const raw = db.getRawDb();

  const officeCountRow = raw
    .prepare(
      `SELECT COUNT(*) AS cnt FROM office_employees WHERE status IN ('active', 'probation')`,
    )
    .get() as { cnt: number };
  const outsourcedCountRow = raw
    .prepare(
      `SELECT COUNT(*) AS cnt FROM outsourced_workers WHERE status IN ('active', 'probation')`,
    )
    .get() as { cnt: number };

  const officeSheet = getOfficePayrollSheet(db, month);
  const officeGrossTotal = officeSheet.reduce((sum, row) => sum + row.result.grossPay, 0);

  const projects = listProjects(db);
  let outsourcedGrossTotal = 0;
  const projectCosts: DashboardSummary['projectCosts'] = [];
  for (const project of projects) {
    const summary = getProjectCostSummary(db, project.id, month);
    outsourcedGrossTotal += summary.totalWorkerGross;
    projectCosts.push({
      projectId: project.id,
      projectCode: project.code,
      projectName: project.name,
      workerCount: summary.workerCount,
      totalProjectCost: summary.totalProjectCost,
      totalWorkerGross: summary.totalWorkerGross,
      totalExtraCosts: summary.totalExtraCosts,
    });
  }

  const advRow = raw
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM salary_advances
       WHERE period_month = ? AND status = 'paid'`,
    )
    .get(month) as { total: number };

  const pendingLeaves = listLeaveRequests(db, { status: 'pending' });

  const mismatchRows = raw
    .prepare(
      `SELECT pr.project_id, p.code AS project_code, p.name AS project_name, COUNT(*) AS mismatch_count
       FROM partner_reconciliations pr
       INNER JOIN projects p ON p.id = pr.project_id
       WHERE pr.month = ? AND pr.match_status = 'mismatch'
       GROUP BY pr.project_id, p.code, p.name
       ORDER BY p.code ASC`,
    )
    .all(month) as unknown as Array<{
    project_id: number;
    project_code: string;
    project_name: string;
    mismatch_count: number;
  }>;

  const mismatchedReconciliations = mismatchRows.reduce(
    (sum, r) => sum + Number(r.mismatch_count),
    0,
  );

  return {
    month,
    officeHeadcount: Number(officeCountRow.cnt),
    outsourcedHeadcount: Number(outsourcedCountRow.cnt),
    officeGrossTotal,
    outsourcedGrossTotal,
    totalPayrollEstimate: officeGrossTotal + outsourcedGrossTotal,
    totalAdvances: Number(advRow.total),
    pendingLeaveRequests: pendingLeaves.length,
    mismatchedReconciliations,
    projectCosts,
    pendingLeavesPreview: pendingLeaves.slice(0, 10),
    mismatchedProjectsPreview: mismatchRows.map((r) => ({
      projectId: r.project_id,
      projectCode: r.project_code,
      projectName: r.project_name,
      mismatchCount: Number(r.mismatch_count),
    })),
    lastBackupAt: null,
  };
}
