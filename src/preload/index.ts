import { contextBridge, ipcRenderer } from 'electron';
import type { HrApi } from '../shared/types';

const api: HrApi = {
  // Settings & System
  getSettings: () => ipcRenderer.invoke('hr:getSettings'),
  updateSettings: (patch) => ipcRenderer.invoke('hr:updateSettings', patch),
  selectLogoFile: () => ipcRenderer.invoke('hr:selectLogoFile'),
  readLogoDataUrl: (filePath) => ipcRenderer.invoke('hr:readLogoDataUrl', filePath),
  openExportDir: (targetPath) => ipcRenderer.invoke('hr:openExportDir', targetPath),
  loadDemoData: () => ipcRenderer.invoke('hr:loadDemoData'),
  clearDemoData: () => ipcRenderer.invoke('hr:clearDemoData'),
  getDashboardSummary: (month) => ipcRenderer.invoke('hr:getDashboardSummary', month),

  // Backups
  getBackupStatus: () => ipcRenderer.invoke('hr:getBackupStatus'),
  selectBackupDir: () => ipcRenderer.invoke('hr:selectBackupDir'),
  createBackupNow: () => ipcRenderer.invoke('hr:createBackupNow'),
  listBackups: () => ipcRenderer.invoke('hr:listBackups'),
  restoreBackup: (filePath) => ipcRenderer.invoke('hr:restoreBackup', filePath),
  pickAndRestoreBackup: () => ipcRenderer.invoke('hr:pickAndRestoreBackup'),
  openBackupDir: () => ipcRenderer.invoke('hr:openBackupDir'),

  // Periods
  getPeriod: (month) => ipcRenderer.invoke('hr:getPeriod', month),
  updateOfficeStandardDays: (month, days) =>
    ipcRenderer.invoke('hr:updateOfficeStandardDays', month, days),
  lockOfficePeriod: (month) => ipcRenderer.invoke('hr:lockOfficePeriod', month),
  unlockOfficePeriod: (month, refreshRates) =>
    ipcRenderer.invoke('hr:unlockOfficePeriod', month, refreshRates),
  refreshOfficePeriodRates: (month) => ipcRenderer.invoke('hr:refreshOfficePeriodRates', month),

  // Office Employees
  listOfficeEmployees: (filter) => ipcRenderer.invoke('hr:listOfficeEmployees', filter),
  getOfficeEmployee: (id) => ipcRenderer.invoke('hr:getOfficeEmployee', id),
  saveOfficeEmployee: (employee) => ipcRenderer.invoke('hr:saveOfficeEmployee', employee),
  deleteOfficeEmployee: (id) => ipcRenderer.invoke('hr:deleteOfficeEmployee', id),

  // Office Attendance
  getOfficeAttendance: (month) => ipcRenderer.invoke('hr:getOfficeAttendance', month),
  saveOfficeAttendanceCells: (rows) => ipcRenderer.invoke('hr:saveOfficeAttendanceCells', rows),
  fillOfficeAttendanceSchedule: (month, code) =>
    ipcRenderer.invoke('hr:fillOfficeAttendanceSchedule', month, code),
  applyOfficeHoliday: (month, workDate) =>
    ipcRenderer.invoke('hr:applyOfficeHoliday', month, workDate),

  // Annual Leave
  listAnnualLeaveBalances: (year) => ipcRenderer.invoke('hr:listAnnualLeaveBalances', year),
  saveAnnualLeaveBalance: (balance) => ipcRenderer.invoke('hr:saveAnnualLeaveBalance', balance),
  listLeaveRequests: (filter) => ipcRenderer.invoke('hr:listLeaveRequests', filter),
  saveLeaveRequest: (req) => ipcRenderer.invoke('hr:saveLeaveRequest', req),
  previewApproveLeave: (id) => ipcRenderer.invoke('hr:previewApproveLeave', id),
  approveLeaveRequest: (id, conflictStrategy) =>
    ipcRenderer.invoke('hr:approveLeaveRequest', id, conflictStrategy),
  rejectLeaveRequest: (id) => ipcRenderer.invoke('hr:rejectLeaveRequest', id),
  cancelLeaveRequest: (id) => ipcRenderer.invoke('hr:cancelLeaveRequest', id),

  // Office Payroll
  getOfficePayroll: (month) => ipcRenderer.invoke('hr:getOfficePayroll', month),
  saveOfficePayrollInput: (input) => ipcRenderer.invoke('hr:saveOfficePayrollInput', input),

  // Projects & Rates
  listProjects: (filter) => ipcRenderer.invoke('hr:listProjects', filter),
  getProject: (id) => ipcRenderer.invoke('hr:getProject', id),
  saveProject: (project) => ipcRenderer.invoke('hr:saveProject', project),
  saveProjectRates: (config) => ipcRenderer.invoke('hr:saveProjectRates', config),
  getProjectPeriodState: (projectId, month) =>
    ipcRenderer.invoke('hr:getProjectPeriodState', projectId, month),
  setProjectAttendanceMode: (projectId, month, mode, copyFromDaily) =>
    ipcRenderer.invoke('hr:setProjectAttendanceMode', projectId, month, mode, copyFromDaily),
  lockProjectPeriod: (projectId, month) =>
    ipcRenderer.invoke('hr:lockProjectPeriod', projectId, month),
  unlockProjectPeriod: (projectId, month, refreshRates) =>
    ipcRenderer.invoke('hr:unlockProjectPeriod', projectId, month, refreshRates),
  refreshProjectPeriodRates: (projectId, month) =>
    ipcRenderer.invoke('hr:refreshProjectPeriodRates', projectId, month),

  // Outsourced Workers & Assignments
  listOutsourcedWorkers: (filter) => ipcRenderer.invoke('hr:listOutsourcedWorkers', filter),
  saveOutsourcedWorker: (worker) => ipcRenderer.invoke('hr:saveOutsourcedWorker', worker),
  listWorkerAssignments: (filter) => ipcRenderer.invoke('hr:listWorkerAssignments', filter),
  saveWorkerAssignment: (assignment) => ipcRenderer.invoke('hr:saveWorkerAssignment', assignment),
  transferWorker: (params) => ipcRenderer.invoke('hr:transferWorker', params),

  // Outsourced Attendance
  getOutsourcedDaily: (projectId, month) =>
    ipcRenderer.invoke('hr:getOutsourcedDaily', projectId, month),
  saveOutsourcedDaily: (rows) => ipcRenderer.invoke('hr:saveOutsourcedDaily', rows),
  getOutsourcedSummary: (projectId, month) =>
    ipcRenderer.invoke('hr:getOutsourcedSummary', projectId, month),
  saveOutsourcedSummary: (rows) => ipcRenderer.invoke('hr:saveOutsourcedSummary', rows),

  // Partner Reconciliation
  getReconciliations: (projectId, month) =>
    ipcRenderer.invoke('hr:getReconciliations', projectId, month),
  previewPartnerExcelImport: (projectId, month, filePath, mappingOverride) =>
    ipcRenderer.invoke('hr:previewPartnerExcelImport', projectId, month, filePath, mappingOverride),
  applyPartnerExcelImport: (params) => ipcRenderer.invoke('hr:applyPartnerExcelImport', params),
  saveReconciliationRow: (row) => ipcRenderer.invoke('hr:saveReconciliationRow', row),
  bulkResolveReconciliations: (projectId, month, resolution) =>
    ipcRenderer.invoke('hr:bulkResolveReconciliations', projectId, month, resolution),
  syncReconciliationFromVb: (projectId, month) =>
    ipcRenderer.invoke('hr:syncReconciliationFromVb', projectId, month),
  linkReconciliationWorker: (reconciliationId, workerId) =>
    ipcRenderer.invoke('hr:linkReconciliationWorker', reconciliationId, workerId),
  quickCreateWorkerFromReconciliation: (reconciliationId) =>
    ipcRenderer.invoke('hr:quickCreateWorkerFromReconciliation', reconciliationId),

  // Salary Advances
  listSalaryAdvances: (filter) => ipcRenderer.invoke('hr:listSalaryAdvances', filter),
  saveSalaryAdvance: (advance) => ipcRenderer.invoke('hr:saveSalaryAdvance', advance),
  saveSalaryAdvancesBulk: (advances) => ipcRenderer.invoke('hr:saveSalaryAdvancesBulk', advances),
  cancelSalaryAdvance: (id) => ipcRenderer.invoke('hr:cancelSalaryAdvance', id),

  // Outsourced Payroll & Extra Costs
  getOutsourcedPayroll: (projectId, month) =>
    ipcRenderer.invoke('hr:getOutsourcedPayroll', projectId, month),
  saveOutsourcedPayrollInput: (input) =>
    ipcRenderer.invoke('hr:saveOutsourcedPayrollInput', input),
  listProjectExtraCosts: (projectId, month) =>
    ipcRenderer.invoke('hr:listProjectExtraCosts', projectId, month),
  saveProjectExtraCost: (cost) => ipcRenderer.invoke('hr:saveProjectExtraCost', cost),
  deleteProjectExtraCost: (id) => ipcRenderer.invoke('hr:deleteProjectExtraCost', id),
  getProjectCostSummary: (projectId, month) =>
    ipcRenderer.invoke('hr:getProjectCostSummary', projectId, month),

  // Payslips & Excel/PDF Exports
  buildPayslipViews: (params) => ipcRenderer.invoke('hr:buildPayslipViews', params),
  exportPayslipsPdf: (params) => ipcRenderer.invoke('hr:exportPayslipsPdf', params),
  exportPayslipsExcel: (params) => ipcRenderer.invoke('hr:exportPayslipsExcel', params),
  exportReportExcel: (params) => ipcRenderer.invoke('hr:exportReportExcel', params),
  downloadExcelTemplate: (type) => ipcRenderer.invoke('hr:downloadExcelTemplate', type),
  importOfficeAttendanceExcel: (month) =>
    ipcRenderer.invoke('hr:importOfficeAttendanceExcel', month),
  importOutsourcedWorkersExcel: (projectId) =>
    ipcRenderer.invoke('hr:importOutsourcedWorkersExcel', projectId),
  previewOutsourcedWorkersExcel: (filePath, mappingOverride, autoDetect) =>
    ipcRenderer.invoke('hr:previewOutsourcedWorkersExcel', filePath, mappingOverride, autoDetect),
  applyOutsourcedWorkersExcel: (params) =>
    ipcRenderer.invoke('hr:applyOutsourcedWorkersExcel', params),
};

contextBridge.exposeInMainWorld('hrApi', api);
