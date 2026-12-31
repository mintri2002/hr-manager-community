export type RoundingStep = 1 | 1000;
export type WorkSchedule = 'mon_sat' | 'mon_fri';
export type PeriodStatus = 'draft' | 'locked';

export type EmployeeStatus = 'active' | 'probation' | 'inactive';
export type ProjectStatus = 'active' | 'paused' | 'ended';

export type OfficeAttendanceCode = 'X' | 'N' | 'P' | 'P/2' | 'L' | 'CD' | 'KL' | 'M' | null;
export type LeaveType = 'annual' | 'unpaid' | 'other_regime';
export type LeaveSession = 'full' | 'morning' | 'afternoon';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type LeaveConflictStrategy = 'overwrite' | 'fill_empty';

export type AllowanceCalcBasis = 'work_days' | 'paid_days' | 'fixed';
export type KpiInputMode = 'percent' | 'manual';

export type ProjectAllowanceType = 'per_work_day' | 'fixed_monthly' | 'attendance_bonus';
export type NightMode = 'fixed_rate' | 'percent_markup';
export type OutsourcedCalcMode = 'hourly' | 'shift';
export type OutsourcedAttendanceMode = 'daily' | 'summary';
export type OutsourcedShiftType = 'day' | 'night' | 'off';

export type MatchStatus = 'matched' | 'mismatch' | 'only_vb' | 'only_partner';
export type ReconciliationResolution = 'use_vb' | 'use_partner' | 'manual';
export type DuplicateCardStrategy = 'sum' | 'keep_separate';

export type AdvanceScope = 'office' | 'outsourced';
export type AdvanceMethod = 'cash' | 'bank_transfer';
export type AdvanceStatus = 'paid' | 'cancelled';

export type BackupErrorCode =
  | 'BACKUP_DIR_UNAVAILABLE'
  | 'BACKUP_FAILED'
  | 'INVALID_BACKUP_FILE';

export interface CompanyInfo {
  name: string;
  address: string;
  phone: string;
  taxCode: string;
  logoPath: string | null;
  preparedBy: string;
  directorName: string;
}

export interface AppSettings {
  company: CompanyInfo;
  workSchedule: WorkSchedule;
  hoursPerDayOffice: number;
  capOfficeRateRatio: boolean;
  lateGraceCount: number;
  lateFinePerTime: number;
  officeOtRateNormal: number;
  officeOtRateWeekend: number;
  officeOtRateHoliday: number;
  roundingStep: RoundingStep;
  backupDir: string | null;
  autoBackupOnClose: boolean;
  maxBackups: number;
  hasCompletedBackupSetup: boolean;
  demoDataLoaded: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  company: {
    name: 'Công ty của bạn',
    address: '',
    phone: '',
    taxCode: '',
    logoPath: null,
    preparedBy: '',
    directorName: '',
  },
  workSchedule: 'mon_sat',
  hoursPerDayOffice: 8,
  capOfficeRateRatio: true,
  lateGraceCount: 0,
  lateFinePerTime: 0,
  officeOtRateNormal: 1.5,
  officeOtRateWeekend: 2.0,
  officeOtRateHoliday: 3.0,
  roundingStep: 1,
  backupDir: null,
  autoBackupOnClose: true,
  maxBackups: 30,
  hasCompletedBackupSetup: false,
  demoDataLoaded: false,
};

export interface FormulaLine {
  label: string;
  formula: string;
  amount: number;
  category: 'income' | 'deduction' | 'info';
}

export interface PayrollPeriod {
  month: string; // YYYY-MM
  officeStandardDays: number;
  officeStatus: PeriodStatus;
  lockedAt: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/* ==================== OFFICE BLOCK ==================== */

export interface OfficeAllowance {
  id?: number;
  employeeId?: number;
  name: string;
  amount: number;
  calcBasis: AllowanceCalcBasis;
}

export interface OfficeEmployee {
  id: number;
  employeeCode: string;
  fullName: string;
  department: string;
  position: string;
  phone: string;
  citizenId: string;
  bankAccount: string;
  bankName: string;
  startDate: string; // YYYY-MM-DD
  endDate: string | null;
  status: EmployeeStatus;
  baseSalary: number;
  insuranceSalary: number;
  insuranceEnabled: boolean;
  bhxhRate: number;
  bhytRate: number;
  bhtnRate: number;
  fixedDeduction: number;
  kpiMode: KpiInputMode;
  kpiBaseAmount: number;
  annualLeaveQuota: number;
  allowances: OfficeAllowance[];
  note: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface OfficeAttendanceRow {
  id?: number;
  employeeId: number;
  workDate: string; // YYYY-MM-DD
  code: OfficeAttendanceCode;
  otNormal: number;
  otWeekend: number;
  otHoliday: number;
  leaveRequestId: number | null;
  note: string;
}

export interface OfficeAttendanceSummary {
  workDays: number;
  leaveDays: number;
  holidayDays: number;
  unpaidDays: number;
  lateCount: number;
  paidDays: number;
  otNormal: number;
  otWeekend: number;
  otHoliday: number;
  countsByCode: Record<Exclude<OfficeAttendanceCode, null>, number>;
}

export interface LeaveRequest {
  id: number;
  employeeId: number;
  employeeCode?: string;
  employeeName?: string;
  leaveType: LeaveType;
  otherRegimePaid: boolean;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  session: LeaveSession;
  totalDays: number;
  reason: string;
  status: LeaveStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface LeaveApprovalConflictInfo {
  workingDates: string[];
  conflictDates: Array<{
    workDate: string;
    existingCode: OfficeAttendanceCode;
  }>;
  projectedRemainingDays: number | null;
  exceedsQuota: boolean;
}

export interface AnnualLeaveBalance {
  id?: number;
  employeeId: number;
  employeeCode?: string;
  employeeName?: string;
  department?: string;
  year: number;
  carryOverDays: number;
  annualQuotaDays: number;
  adjustmentDays: number;
  adjustmentNote: string;
  totalQuota: number;
  usedDays: number; // Always computed from office_attendance_daily (P=1, P/2=0.5)
  remainingDays: number;
}

export interface OfficePayrollInput {
  id?: number;
  employeeId: number;
  month: string; // YYYY-MM
  kpiPercent: number;
  kpiManualAmount: number | null;
  otherBonus: number;
  personalIncomeTax: number;
  otherDeduction: number;
  note: string;
}

export interface OfficeAllowanceCalcItem {
  name: string;
  baseAmount: number;
  calcBasis: AllowanceCalcBasis;
  amount: number;
}

export interface OfficePayrollResult {
  employeeId: number;
  month: string;
  standardDays: number;
  workDays: number;
  leaveDays: number;
  holidayDays: number;
  unpaidDays: number;
  paidDays: number;
  lateCount: number;
  otNormal: number;
  otWeekend: number;
  otHoliday: number;
  rateRatio: number;
  workRatio: number;
  hourlyRate: number;
  basePay: number;
  allowanceItems: OfficeAllowanceCalcItem[];
  totalAllowances: number;
  otPay: number;
  kpiBonus: number;
  otherBonus: number;
  grossPay: number;
  bhxh: number;
  bhyt: number;
  bhtn: number;
  totalInsurance: number;
  personalIncomeTax: number;
  fixedDeduction: number;
  lateFine: number;
  otherDeduction: number;
  totalAdvance: number;
  totalDeductions: number;
  netPay: number;
  explanations: FormulaLine[];
}

export interface OfficePayrollRow {
  employee: OfficeEmployee;
  input: OfficePayrollInput;
  result: OfficePayrollResult;
  isFromSnapshot: boolean;
}

export interface OfficePayrollSnapshot {
  employeeId: number;
  month: string;
  inputJson: string;
  ratesJson: string;
  resultJson: string;
  netPay: number;
  createdAt?: string;
}

/* ==================== OUTSOURCED BLOCK ==================== */

export interface ProjectAllowance {
  id: string;
  name: string;
  type: ProjectAllowanceType;
  amount: number;
  minDays?: number;
}

export interface ProjectRateConfig {
  projectId: number;
  calcMode: OutsourcedCalcMode;
  hoursPerShift: number;
  workerDayRate: number;
  nightMode: NightMode;
  workerNightRate: number;
  nightMarkupPercent: number;
  nightExtraAllowance: number;
  otRateNormal: number;
  otRateWeekend: number;
  otRateHoliday: number;
  partnerDayRate: number | null;
  partnerNightRate: number | null;
  partnerOtRateNormal: number | null;
  partnerOtRateWeekend: number | null;
  partnerOtRateHoliday: number | null;
  defaultDeduction: number;
  allowances: ProjectAllowance[];
}

export interface Project {
  id: number;
  code: string;
  name: string;
  partnerContact: string;
  defaultAttendanceMode: OutsourcedAttendanceMode;
  status: ProjectStatus;
  partnerColumnMapJson: string | null;
  note: string;
  rateConfig?: ProjectRateConfig;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProjectPeriodState {
  projectId: number;
  month: string;
  attendanceMode: OutsourcedAttendanceMode;
  status: PeriodStatus;
  lockedAt: string | null;
}

export interface OutsourcedWorker {
  id: number;
  workerCode: string;
  fullName: string;
  phone: string;
  citizenId: string;
  bankAccount: string;
  bankName: string;
  status: EmployeeStatus;
  note: string;
  currentAssignment?: WorkerProjectAssignment | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkerProjectAssignment {
  id: number;
  workerId: number;
  workerCode?: string;
  workerName?: string;
  projectId: number;
  projectCode?: string;
  projectName?: string;
  factoryCardCode: string;
  startDate: string; // YYYY-MM-DD
  endDate: string | null;
  status: 'active' | 'ended';
  overrideRates: Partial<ProjectRateConfig> | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface OutsourcedDailyRow {
  id?: number;
  workerId: number;
  projectId: number;
  workDate: string; // YYYY-MM-DD
  shiftType: OutsourcedShiftType;
  dayQty: number;
  nightQty: number;
  otNormal: number;
  otWeekend: number;
  otHoliday: number;
  note: string;
}

export interface OutsourcedSummaryRow {
  id?: number;
  workerId: number;
  workerCode?: string;
  workerName?: string;
  factoryCardCode?: string;
  projectId: number;
  month: string; // YYYY-MM
  dayQty: number;
  nightQty: number;
  nightShiftCount: number | null;
  workDaysCount: number | null;
  otNormal: number;
  otWeekend: number;
  otHoliday: number;
  note: string;
}

/* ==================== PARTNER RECONCILIATION ==================== */

export interface WorkerColumnMapping {
  sheetName: string;
  headerRow: number; // 1-indexed
  workerCodeCol: string | null;
  factoryCardCodeCol: string | null;
  fullNameCol: string | null;
  phoneCol: string | null;
  citizenIdCol: string | null;
  bankAccountCol: string | null;
  bankNameCol: string | null;
  startDateCol: string | null;
  noteCol: string | null;
}

export interface WorkerImportRowRaw {
  rowIndex: number;
  workerCode: string;
  factoryCardCode: string;
  fullName: string;
  phone: string;
  citizenId: string;
  bankAccount: string;
  bankName: string;
  startDate: string;
  note: string;
}

export interface WorkerImportPreview {
  filePath: string;
  sheets: string[];
  selectedSheet: string;
  headers: Array<{ col: string; label: string }>;
  suggestedMapping: WorkerColumnMapping;
  rows: WorkerImportRowRaw[];
  warnings: string[];
}

export interface PartnerColumnMapping {
  sheetName: string;
  headerRow: number; // 1-indexed
  factoryCardCodeCol: string | null;
  fullNameCol: string | null;
  dayQtyCol: string | null;
  nightQtyCol: string | null;
  nightShiftCountCol: string | null;
  workDaysCountCol: string | null;
  otNormalCol: string | null;
  otWeekendCol: string | null;
  otHolidayCol: string | null;
}

export interface PartnerImportRowRaw {
  rowIndex: number;
  factoryCardCode: string;
  partnerName: string;
  dayQty: number;
  nightQty: number;
  nightShiftCount: number | null;
  workDaysCount: number | null;
  otNormal: number;
  otWeekend: number;
  otHoliday: number;
}

export interface PartnerDuplicateGroup {
  normalizedCardCode: string;
  count: number;
  rows: PartnerImportRowRaw[];
}

export interface PartnerImportPreview {
  filePath: string;
  sheets: string[];
  selectedSheet: string;
  headers: Array<{ col: string; label: string }>;
  suggestedMapping: PartnerColumnMapping;
  rows: PartnerImportRowRaw[];
  duplicateGroups: PartnerDuplicateGroup[];
  warnings: string[];
}

export interface PartnerReconciliationRow {
  id?: number;
  projectId: number;
  month: string;
  matchKey: string;
  workerId: number | null;
  workerCode?: string;
  factoryCardCode: string;
  partnerName: string;
  partnerDayQty: number;
  partnerNightQty: number;
  partnerNightShiftCount: number | null;
  partnerWorkDaysCount: number | null;
  partnerOtNormal: number;
  partnerOtWeekend: number;
  partnerOtHoliday: number;
  vbDayQty: number;
  vbNightQty: number;
  vbNightShiftCount: number | null;
  vbWorkDaysCount: number | null;
  vbOtNormal: number;
  vbOtWeekend: number;
  vbOtHoliday: number;
  matchStatus: MatchStatus;
  resolution: ReconciliationResolution;
  finalDayQty: number;
  finalNightQty: number;
  finalNightShiftCount: number | null;
  finalWorkDaysCount: number | null;
  finalOtNormal: number;
  finalOtWeekend: number;
  finalOtHoliday: number;
  needsNameConfirm?: boolean;
  note: string;
}

/* ==================== ADVANCES & OUTSOURCED PAYROLL ==================== */

export interface SalaryAdvance {
  id: number;
  scope: AdvanceScope;
  employeeId: number | null;
  workerId: number | null;
  projectId: number | null;
  personCode?: string;
  personName?: string;
  projectName?: string;
  periodMonth: string; // YYYY-MM
  advanceDate: string; // YYYY-MM-DD
  amount: number;
  method: AdvanceMethod;
  status: AdvanceStatus;
  note: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface OutsourcedPayrollInput {
  id?: number;
  workerId: number;
  projectId: number;
  month: string;
  otherBonus: number;
  otherDeduction: number;
  note: string;
}

export interface OutsourcedAllowanceCalcItem {
  id: string;
  name: string;
  type: ProjectAllowanceType;
  baseAmount: number;
  minDays?: number;
  qualified: boolean;
  amount: number;
}

export interface OutsourcedPayrollResult {
  workerId: number;
  projectId: number;
  month: string;
  calcMode: OutsourcedCalcMode;
  dayQty: number;
  nightQty: number;
  nightShiftCount: number;
  workDaysCount: number;
  otNormal: number;
  otWeekend: number;
  otHoliday: number;
  dayUnitRate: number;
  nightUnitRate: number;
  otBaseHourRate: number;
  dayPay: number;
  nightPay: number;
  nightExtraPay: number;
  ot1Pay: number;
  ot2Pay: number;
  ot3Pay: number;
  totalOtPay: number;
  allowanceItems: OutsourcedAllowanceCalcItem[];
  totalAllowances: number;
  otherBonus: number;
  grossPay: number;
  defaultDeduction: number;
  otherDeduction: number;
  totalAdvance: number;
  totalDeductions: number;
  netPay: number;
  explanations: FormulaLine[];
}

export interface OutsourcedPayrollRow {
  worker: OutsourcedWorker;
  assignment: WorkerProjectAssignment;
  effectiveRates: ProjectRateConfig;
  input: OutsourcedPayrollInput;
  result: OutsourcedPayrollResult;
  source: 'reconciliation' | 'attendance';
  isFromSnapshot: boolean;
}

export interface OutsourcedPayrollSnapshot {
  workerId: number;
  projectId: number;
  month: string;
  inputJson: string;
  ratesJson: string;
  resultJson: string;
  netPay: number;
  createdAt?: string;
}

export interface ProjectExtraCost {
  id: number;
  projectId: number;
  month: string; // YYYY-MM
  category: string;
  description: string;
  amount: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProjectCostSummary {
  projectId: number;
  month: string;
  workerCount: number;
  totalDayQty: number;
  totalNightQty: number;
  totalOtHours: number;
  totalWorkerGross: number;
  totalAllowances: number;
  totalOtherBonus: number;
  totalAdvance: number;
  totalNetPay: number;
  totalExtraCosts: number;
  totalProjectCost: number;
  hasPartnerRates: boolean;
  revenue: number;
  profit: number;
  marginPercent: number;
}

/* ==================== PAYSLIPS, BACKUPS & SYSTEM ==================== */

export interface PayslipViewData {
  scope: AdvanceScope;
  month: string; // YYYY-MM
  company: CompanyInfo;
  personCode: string;
  factoryCardCode?: string;
  fullName: string;
  departmentOrProject: string;
  position?: string;
  bankAccount: string;
  bankName: string;
  attendanceLines: Array<{ label: string; value: string }>;
  incomeLines: FormulaLine[];
  deductionLines: FormulaLine[];
  grossPay: number;
  totalDeductions: number;
  netPay: number;
  netPayWords: string;
  exportedAt: string; // DD/MM/YYYY
}

export interface BackupFileInfo {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAt: string;
}

export interface BackupStatus {
  dbPath: string;
  backupDir: string | null;
  suggestedBackupDir: string;
  isBackupDirAvailable: boolean;
  errorCode: BackupErrorCode | null;
  errorMessage: string | null;
  lastBackupAt: string | null;
  isDirty: boolean;
  files: BackupFileInfo[];
}

export interface BackupResult {
  ok: boolean;
  filePath?: string;
  fileName?: string;
  sizeBytes?: number;
  createdAt?: string;
  errorCode?: BackupErrorCode;
  dir?: string;
  message?: string;
}

export interface ExportResult {
  ok: boolean;
  cancelled?: boolean;
  filePaths?: string[];
  message?: string;
}

export interface DashboardSummary {
  month: string;
  officeHeadcount: number;
  outsourcedHeadcount: number;
  officeGrossTotal: number;
  outsourcedGrossTotal: number;
  totalPayrollEstimate: number;
  totalAdvances: number;
  pendingLeaveRequests: number;
  mismatchedReconciliations: number;
  projectCosts: Array<{
    projectId: number;
    projectCode: string;
    projectName: string;
    workerCount: number;
    totalProjectCost: number;
    totalWorkerGross: number;
    totalExtraCosts: number;
  }>;
  pendingLeavesPreview: LeaveRequest[];
  mismatchedProjectsPreview: Array<{
    projectId: number;
    projectCode: string;
    projectName: string;
    mismatchCount: number;
  }>;
  lastBackupAt: string | null;
}

export interface HrApi {
  // Settings & System
  getSettings(): Promise<AppSettings>;
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  selectLogoFile(): Promise<string | null>;
  readLogoDataUrl(filePath: string | null): Promise<string | null>;
  openExportDir(targetPath: string): Promise<{ ok: boolean; message?: string }>;
  loadDemoData(): Promise<{ ok: boolean; message: string }>;
  clearDemoData(): Promise<{ ok: boolean; message: string }>;
  getDashboardSummary(month: string): Promise<DashboardSummary>;

  // Backups
  getBackupStatus(): Promise<BackupStatus>;
  selectBackupDir(): Promise<{ ok: boolean; dir: string | null; status: BackupStatus }>;
  createBackupNow(): Promise<BackupResult>;
  listBackups(): Promise<BackupFileInfo[]>;
  restoreBackup(filePath: string): Promise<BackupResult>;
  pickAndRestoreBackup(): Promise<BackupResult>;
  openBackupDir(): Promise<{ ok: boolean; message?: string }>;

  // Periods
  getPeriod(month: string): Promise<PayrollPeriod>;
  updateOfficeStandardDays(month: string, days: number): Promise<PayrollPeriod>;
  lockOfficePeriod(month: string): Promise<PayrollPeriod>;
  unlockOfficePeriod(month: string, refreshRates?: boolean): Promise<PayrollPeriod>;
  refreshOfficePeriodRates(month: string): Promise<PayrollPeriod>;

  // Office Employees
  listOfficeEmployees(filter?: { status?: EmployeeStatus | 'all'; department?: string; search?: string }): Promise<OfficeEmployee[]>;
  getOfficeEmployee(id: number): Promise<OfficeEmployee | null>;
  saveOfficeEmployee(employee: Omit<OfficeEmployee, 'id'> & { id?: number }): Promise<OfficeEmployee>;
  deleteOfficeEmployee(id: number): Promise<{ ok: boolean }>;

  // Office Attendance
  getOfficeAttendance(month: string): Promise<OfficeAttendanceRow[]>;
  saveOfficeAttendanceCells(rows: OfficeAttendanceRow[]): Promise<{ ok: boolean }>;
  fillOfficeAttendanceSchedule(month: string, code: OfficeAttendanceCode): Promise<{ updated: number }>;
  applyOfficeHoliday(month: string, workDate: string): Promise<{ updated: number }>;

  // Annual Leave
  listAnnualLeaveBalances(year: number): Promise<AnnualLeaveBalance[]>;
  saveAnnualLeaveBalance(balance: {
    employeeId: number;
    year: number;
    carryOverDays: number;
    annualQuotaDays: number;
    adjustmentDays: number;
    adjustmentNote: string;
  }): Promise<AnnualLeaveBalance>;
  listLeaveRequests(filter?: { year?: number; month?: string; status?: LeaveStatus | 'all'; employeeId?: number }): Promise<LeaveRequest[]>;
  saveLeaveRequest(req: Omit<LeaveRequest, 'id' | 'status'> & { id?: number }): Promise<LeaveRequest>;
  previewApproveLeave(id: number): Promise<LeaveApprovalConflictInfo>;
  approveLeaveRequest(id: number, conflictStrategy?: LeaveConflictStrategy): Promise<LeaveRequest>;
  rejectLeaveRequest(id: number): Promise<LeaveRequest>;
  cancelLeaveRequest(id: number): Promise<LeaveRequest>;

  // Office Payroll
  getOfficePayroll(month: string): Promise<OfficePayrollRow[]>;
  saveOfficePayrollInput(input: OfficePayrollInput): Promise<OfficePayrollInput>;

  // Projects & Rates
  listProjects(filter?: { status?: ProjectStatus | 'all'; search?: string }): Promise<Project[]>;
  getProject(id: number): Promise<Project | null>;
  saveProject(project: Omit<Project, 'id'> & { id?: number }): Promise<Project>;
  saveProjectRates(config: ProjectRateConfig): Promise<ProjectRateConfig>;
  getProjectPeriodState(projectId: number, month: string): Promise<ProjectPeriodState>;
  setProjectAttendanceMode(projectId: number, month: string, mode: OutsourcedAttendanceMode, copyFromDaily?: boolean): Promise<ProjectPeriodState>;
  lockProjectPeriod(projectId: number, month: string): Promise<ProjectPeriodState>;
  unlockProjectPeriod(projectId: number, month: string, refreshRates?: boolean): Promise<ProjectPeriodState>;
  refreshProjectPeriodRates(projectId: number, month: string): Promise<ProjectPeriodState>;

  // Outsourced Workers & Assignments
  listOutsourcedWorkers(filter?: { projectId?: number; status?: EmployeeStatus | 'all'; search?: string }): Promise<OutsourcedWorker[]>;
  saveOutsourcedWorker(worker: Omit<OutsourcedWorker, 'id'> & { id?: number }): Promise<OutsourcedWorker>;
  listWorkerAssignments(filter?: { projectId?: number; workerId?: number; month?: string }): Promise<WorkerProjectAssignment[]>;
  saveWorkerAssignment(assignment: Omit<WorkerProjectAssignment, 'id'> & { id?: number }): Promise<WorkerProjectAssignment>;
  transferWorker(params: {
    workerId: number;
    fromAssignmentId: number;
    endDate: string;
    toProjectId: number;
    factoryCardCode: string;
    startDate: string;
    overrideRates?: Partial<ProjectRateConfig> | null;
  }): Promise<WorkerProjectAssignment>;

  // Outsourced Attendance
  getOutsourcedDaily(projectId: number, month: string): Promise<OutsourcedDailyRow[]>;
  saveOutsourcedDaily(rows: OutsourcedDailyRow[]): Promise<{ ok: boolean }>;
  getOutsourcedSummary(projectId: number, month: string): Promise<OutsourcedSummaryRow[]>;
  saveOutsourcedSummary(rows: OutsourcedSummaryRow[]): Promise<{ ok: boolean }>;

  // Partner Reconciliation
  getReconciliations(projectId: number, month: string): Promise<PartnerReconciliationRow[]>;
  previewPartnerExcelImport(projectId: number, month: string, filePath?: string, mappingOverride?: Partial<PartnerColumnMapping>): Promise<PartnerImportPreview | null>;
  applyPartnerExcelImport(params: {
    projectId: number;
    month: string;
    filePath: string;
    mapping: PartnerColumnMapping;
    duplicateStrategy: DuplicateCardStrategy;
  }): Promise<PartnerReconciliationRow[]>;
  saveReconciliationRow(row: PartnerReconciliationRow): Promise<PartnerReconciliationRow>;
  bulkResolveReconciliations(projectId: number, month: string, resolution: Exclude<ReconciliationResolution, 'manual'>): Promise<PartnerReconciliationRow[]>;
  syncReconciliationFromVb(projectId: number, month: string): Promise<PartnerReconciliationRow[]>;
  linkReconciliationWorker(reconciliationId: number, workerId: number): Promise<PartnerReconciliationRow>;
  quickCreateWorkerFromReconciliation(reconciliationId: number): Promise<PartnerReconciliationRow>;

  // Salary Advances
  listSalaryAdvances(filter?: {
    month?: string;
    scope?: AdvanceScope | 'all';
    projectId?: number;
    status?: AdvanceStatus | 'all';
    search?: string;
  }): Promise<SalaryAdvance[]>;
  saveSalaryAdvance(advance: Omit<SalaryAdvance, 'id'> & { id?: number }): Promise<SalaryAdvance>;
  saveSalaryAdvancesBulk(advances: Array<Omit<SalaryAdvance, 'id'>>): Promise<SalaryAdvance[]>;
  cancelSalaryAdvance(id: number): Promise<SalaryAdvance>;

  // Outsourced Payroll & Extra Costs
  getOutsourcedPayroll(projectId: number, month: string): Promise<OutsourcedPayrollRow[]>;
  saveOutsourcedPayrollInput(input: OutsourcedPayrollInput): Promise<OutsourcedPayrollInput>;
  listProjectExtraCosts(projectId: number, month: string): Promise<ProjectExtraCost[]>;
  saveProjectExtraCost(cost: Omit<ProjectExtraCost, 'id'> & { id?: number }): Promise<ProjectExtraCost>;
  deleteProjectExtraCost(id: number): Promise<{ ok: boolean }>;
  getProjectCostSummary(projectId: number, month: string): Promise<ProjectCostSummary>;

  // Payslips & Excel/PDF Exports
  buildPayslipViews(params: {
    scope: AdvanceScope;
    month: string;
    projectId?: number;
    ids: number[];
  }): Promise<PayslipViewData[]>;
  exportPayslipsPdf(params: {
    scope: AdvanceScope;
    month: string;
    projectId?: number;
    ids: number[];
    mode: 'merged' | 'separate';
    pageSize?: 'A4' | 'A5';
  }): Promise<ExportResult>;
  exportPayslipsExcel(params: {
    scope: AdvanceScope;
    month: string;
    projectId?: number;
    ids: number[];
    mode: 'merged' | 'separate';
    pageSize?: 'A4' | 'A5';
  }): Promise<ExportResult>;
  exportReportExcel(params: {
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
  }): Promise<ExportResult>;
  downloadExcelTemplate(type: 'office_attendance' | 'outsourced_workers' | 'partner_attendance'): Promise<ExportResult>;
  importOfficeAttendanceExcel(month: string): Promise<{ ok: boolean; cancelled?: boolean; imported?: number; warnings?: string[] }>;
  importOutsourcedWorkersExcel(projectId: number): Promise<{ ok: boolean; cancelled?: boolean; imported?: number; warnings?: string[] }>;
  previewOutsourcedWorkersExcel(
    filePath?: string,
    mappingOverride?: Partial<WorkerColumnMapping>,
    autoDetect?: boolean,
  ): Promise<WorkerImportPreview | null>;
  applyOutsourcedWorkersExcel(params: {
    projectId: number;
    filePath: string;
    mapping: WorkerColumnMapping;
  }): Promise<{ ok: boolean; imported: number; created: number; updated: number; warnings: string[] }>;
}
