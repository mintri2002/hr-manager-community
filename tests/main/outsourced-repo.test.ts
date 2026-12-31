import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAdvance } from '../../src/main/db/advances-repo';
import { AppDatabase } from '../../src/main/db/database';
import {
  createLeaveRequest,
  saveOfficeEmployee,
  saveOfficePayrollInput,
  upsertOfficeAttendanceCells,
} from '../../src/main/db/office-repo';
import {
  applyPartnerImportRows,
  bulkResolveReconciliations,
  deleteProjectExtraCost,
  getDashboardSummary,
  getPartnerReconciliations,
  getProjectCostSummary,
  getProjectDailyAttendance,
  getProjectPayrollSheet,
  getProjectPeriodState,
  getProjectRateConfig,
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
} from '../../src/main/db/outsourced-repo';
import type { OfficeEmployee, ProjectRateConfig } from '../../src/shared/types';

const tempDirs: string[] = [];
const openDbs: AppDatabase[] = [];

function createTempAppDb(): AppDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hr_manager-hr-t4-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'hr_manager.db');
  const appDb = new AppDatabase(dbPath);
  appDb.open();
  openDbs.push(appDb);
  return appDb;
}

function makeShiftRates(
  projectId: number,
  overrides: Partial<ProjectRateConfig> = {},
): ProjectRateConfig {
  return {
    projectId,
    calcMode: 'shift',
    hoursPerShift: 8,
    workerDayRate: 240_000,
    nightMode: 'percent_markup',
    workerNightRate: 0,
    nightMarkupPercent: 30,
    nightExtraAllowance: 20_000,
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
    ...overrides,
  };
}

function makeHourlyRates(
  projectId: number,
  overrides: Partial<ProjectRateConfig> = {},
): ProjectRateConfig {
  return {
    projectId,
    calcMode: 'hourly',
    hoursPerShift: 8,
    workerDayRate: 30_000,
    nightMode: 'percent_markup',
    workerNightRate: 0,
    nightMarkupPercent: 30,
    nightExtraAllowance: 50_000,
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
    ...overrides,
  };
}

function makeOfficeEmp(
  overrides: Partial<Omit<OfficeEmployee, 'id' | 'allowances'>> = {},
): Omit<OfficeEmployee, 'id' | 'allowances'> {
  return {
    employeeCode: 'VP01',
    fullName: 'Trần Thị Lan',
    department: 'Nhân sự',
    position: 'Chuyên viên',
    phone: '0900000001',
    citizenId: '079090000001',
    bankAccount: '111222333',
    bankName: 'ACB',
    startDate: '2026-01-01',
    endDate: null,
    status: 'active',
    baseSalary: 12_000_000,
    insuranceSalary: 6_000_000,
    insuranceEnabled: true,
    bhxhRate: 8,
    bhytRate: 1.5,
    bhtnRate: 1,
    fixedDeduction: 0,
    kpiMode: 'percent',
    kpiBaseAmount: 2_000_000,
    annualLeaveQuota: 12,
    note: '',
    ...overrides,
  };
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('outsourced-repo', () => {
  it('test_mid_month_transfer_preserves_old_card_code_rosters_and_independent_bonuses', () => {
    const db = createTempAppDb();

    const projectA = saveProject(db, {
      code: 'DA-A',
      name: 'Bộ phận / Dự án Alpha',
      partnerContact: 'Anh Bình',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    const projectB = saveProject(db, {
      code: 'DA-B',
      name: 'Bộ phận / Dự án Beta',
      partnerContact: 'Chị Hoa',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });

    saveProjectRateConfig(
      db,
      makeShiftRates(projectA.id, {
        workerDayRate: 240_000,
        nightExtraAllowance: 0,
        allowances: [
          {
            id: 'cc-a',
            name: 'Chuyên cần A',
            type: 'attendance_bonus',
            amount: 500_000,
            minDays: 10,
          },
        ],
      }),
    );
    saveProjectRateConfig(
      db,
      makeShiftRates(projectB.id, {
        workerDayRate: 260_000,
        nightExtraAllowance: 0,
        allowances: [
          {
            id: 'cc-b',
            name: 'Chuyên cần B',
            type: 'attendance_bonus',
            amount: 600_000,
            minDays: 10,
          },
        ],
      }),
    );

    const worker = saveWorker(
      db,
      {
        workerCode: 'CN001',
        fullName: 'Nguyễn Văn Minh',
        phone: '0911222333',
        citizenId: '001090001111',
        bankAccount: '999888777',
        bankName: 'VCB',
        status: 'active',
        note: '',
      },
      {
        projectId: projectA.id,
        factoryCardCode: 'A-001',
        startDate: '2026-01-01',
      },
    );

    // Mid-month transfer on 2026-11-16
    const newAssignment = transferWorkerProject(db, {
      workerId: worker.id,
      fromProjectId: projectA.id,
      toProjectId: projectB.id,
      newFactoryCardCode: 'B-099',
      transferDate: '2026-11-16',
    });
    expect(newAssignment.projectId).toBe(projectB.id);
    expect(newAssignment.factoryCardCode).toBe('B-099');
    expect(newAssignment.startDate).toBe('2026-11-16');

    // Both projects list the worker for 2026-11 with respective card codes
    const rosterA = listProjectRosterForMonth(db, projectA.id, '2026-11');
    const rosterB = listProjectRosterForMonth(db, projectB.id, '2026-11');
    expect(rosterA).toHaveLength(1);
    expect(rosterA[0].factoryCardCode).toBe('A-001');
    expect(rosterA[0].endDate).toBe('2026-11-15');
    expect(rosterB).toHaveLength(1);
    expect(rosterB[0].factoryCardCode).toBe('B-099');
    expect(rosterB[0].startDate).toBe('2026-11-16');

    // Attendance: 12 shifts in A (meets minDays=10), 8 shifts in B (below minDays=10)
    upsertProjectSummaryAttendance(db, projectA.id, '2026-11', [
      {
        workerId: worker.id,
        projectId: projectA.id,
        month: '2026-11',
        dayQty: 12,
        nightQty: 0,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
    ]);
    upsertProjectSummaryAttendance(db, projectB.id, '2026-11', [
      {
        workerId: worker.id,
        projectId: projectB.id,
        month: '2026-11',
        dayQty: 8,
        nightQty: 0,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
    ]);

    // Advance strictly on Project A
    createAdvance(db, {
      scope: 'outsourced',
      employeeId: null,
      workerId: worker.id,
      projectId: projectA.id,
      periodMonth: '2026-11',
      advanceDate: '2026-11-10',
      amount: 1_000_000,
      method: 'cash',
      note: 'Ứng đợt 1 ở A',
    });

    const sheetA = getProjectPayrollSheet(db, projectA.id, '2026-11');
    const sheetB = getProjectPayrollSheet(db, projectB.id, '2026-11');
    expect(sheetA).toHaveLength(1);
    expect(sheetB).toHaveLength(1);

    // Project A: 12 * 240k = 2,880k + 500k bonus = 3,380k - 1,000k advance = 2,380k
    expect(sheetA[0].assignment.factoryCardCode).toBe('A-001');
    expect(sheetA[0].result.totalAllowances).toBe(500_000);
    expect(sheetA[0].result.totalAdvance).toBe(1_000_000);
    expect(sheetA[0].result.netPay).toBe(2_380_000);

    // Project B: 8 * 260k = 2,080k + 0 bonus (independent!) - 0 advance (no double deduct!)
    expect(sheetB[0].assignment.factoryCardCode).toBe('B-099');
    expect(sheetB[0].result.totalAllowances).toBe(0);
    expect(sheetB[0].result.totalAdvance).toBe(0);
    expect(sheetB[0].result.netPay).toBe(2_080_000);
  });

  it('test_reconciliation_matching_fallback_fields_and_only_partner_exclusion', () => {
    const db = createTempAppDb();

    const project = saveProject(db, {
      code: 'DA-H',
      name: 'Kho Logistics H',
      partnerContact: 'Mr. Hùng',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    saveProjectRateConfig(
      db,
      makeHourlyRates(project.id, {
        workerDayRate: 30_000,
        nightExtraAllowance: 50_000,
        allowances: [
          {
            id: 'cc',
            name: 'Chuyên cần',
            type: 'attendance_bonus',
            amount: 400_000,
            minDays: 20,
          },
        ],
      }),
    );

    const wCard = saveWorker(
      db,
      {
        workerCode: 'CN01',
        fullName: 'Lê Hoàng Nam',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'CARD-01', startDate: '2026-01-01' },
    );

    // Two workers with same diacritic-stripped name to test ambiguity flag
    const wDup1 = saveWorker(
      db,
      {
        workerCode: 'CN02',
        fullName: 'Nguyễn Văn Tâm',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'DUP-1', startDate: '2026-01-01' },
    );
    const wDup2 = saveWorker(
      db,
      {
        workerCode: 'CN03',
        fullName: 'Nguyễn Văn Tám',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'DUP-2', startDate: '2026-01-01' },
    );

    // Unique name fallback worker
    const wName = saveWorker(
      db,
      {
        workerCode: 'CN04',
        fullName: 'Phạm Thị Thuỷ',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'NO-MATCH', startDate: '2026-01-01' },
    );

    upsertProjectSummaryAttendance(db, project.id, '2026-11', [
      {
        workerId: wCard.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 160,
        nightQty: 16,
        nightShiftCount: 2,
        workDaysCount: 22,
        otNormal: 4,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
      {
        workerId: wDup1.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 80,
        nightQty: 0,
        nightShiftCount: 0,
        workDaysCount: 10,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
      {
        workerId: wDup2.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 80,
        nightQty: 0,
        nightShiftCount: 0,
        workDaysCount: 10,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
      {
        workerId: wName.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 100,
        nightQty: 0,
        nightShiftCount: 0,
        workDaysCount: 12,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
    ]);

    const recons = applyPartnerImportRows(
      db,
      project.id,
      '2026-11',
      [
        // Mixed case + whitespace card code match; omits nightShiftCount & workDaysCount
        {
          rowIndex: 2,
          factoryCardCode: '  card-01  ',
          partnerName: 'Le Hoang Nam',
          dayQty: 168,
          nightQty: 16,
          nightShiftCount: null,
          workDaysCount: null,
          otNormal: 4,
          otWeekend: 0,
          otHoliday: 0,
        },
        // Ambiguous Vietnamese name match (no card code)
        {
          rowIndex: 3,
          factoryCardCode: '',
          partnerName: 'Nguyen Van Tam',
          dayQty: 80,
          nightQty: 0,
          nightShiftCount: null,
          workDaysCount: null,
          otNormal: 0,
          otWeekend: 0,
          otHoliday: 0,
        },
        // Unique diacritic-insensitive name fallback
        {
          rowIndex: 4,
          factoryCardCode: '',
          partnerName: 'pham thi thuy',
          dayQty: 100,
          nightQty: 0,
          nightShiftCount: null,
          workDaysCount: null,
          otNormal: 0,
          otWeekend: 0,
          otHoliday: 0,
        },
        // Truly unknown partner worker
        {
          rowIndex: 5,
          factoryCardCode: 'NEW-777',
          partnerName: 'Vũ Quốc Khánh',
          dayQty: 40,
          nightQty: 0,
          nightShiftCount: null,
          workDaysCount: 5,
          otNormal: 0,
          otWeekend: 0,
          otHoliday: 0,
        },
      ],
      'sum',
    );

    const cardRow = recons.find((r) => r.workerId === wCard.id);
    expect(cardRow).toBeDefined();
    expect(cardRow!.matchStatus).toBe('mismatch');
    expect(cardRow!.partnerDayQty).toBe(168);
    expect(cardRow!.vbDayQty).toBe(160);

    const nameRow = recons.find((r) => r.workerId === wName.id);
    expect(nameRow).toBeDefined();
    expect(nameRow!.matchStatus).toBe('matched');
    expect(nameRow!.needsNameConfirm).toBe(true);

    const ambiguousRow = recons.find((r) => r.partnerName === 'Nguyen Van Tam');
    expect(ambiguousRow).toBeDefined();
    expect(ambiguousRow!.workerId).toBeNull();
    expect(ambiguousRow!.matchStatus).toBe('only_partner');
    expect(ambiguousRow!.needsNameConfirm).toBe(true);

    const unknownRow = recons.find((r) => r.factoryCardCode === 'NEW-777');
    expect(unknownRow).toBeDefined();
    expect(unknownRow!.workerId).toBeNull();
    expect(unknownRow!.matchStatus).toBe('only_partner');

    // Only 4 linked workers appear in payroll; both only_partner rows are excluded
    const sheetBefore = getProjectPayrollSheet(db, project.id, '2026-11');
    expect(sheetBefore).toHaveLength(4);
    expect(sheetBefore.some((r) => r.worker.fullName === 'Vũ Quốc Khánh')).toBe(false);

    // Bulk resolve to use_partner: fallback nightShiftCount/workDaysCount MUST pull from VB (2 and 22)
    bulkResolveReconciliations(db, project.id, '2026-11', 'use_partner');
    const afterBulk = getPartnerReconciliations(db, project.id, '2026-11');
    const cardAfter = afterBulk.find((r) => r.workerId === wCard.id)!;
    expect(cardAfter.finalDayQty).toBe(168);
    expect(cardAfter.finalNightShiftCount).toBe(2);
    expect(cardAfter.finalWorkDaysCount).toBe(22);

    const sheetAfterBulk = getProjectPayrollSheet(db, project.id, '2026-11');
    const cardPayroll = sheetAfterBulk.find((r) => r.worker.id === wCard.id)!;
    expect(cardPayroll.source).toBe('reconciliation');
    expect(cardPayroll.result.dayQty).toBe(168);
    expect(cardPayroll.result.nightShiftCount).toBe(2);
    expect(cardPayroll.result.workDaysCount).toBe(22);
    // 2 night shifts * 50k = 100k, and 22 workDays >= 20 minDays -> 400k bonus
    expect(cardPayroll.result.nightExtraPay).toBe(100_000);
    expect(cardPayroll.result.totalAllowances).toBe(400_000);

    // Link ambiguous row to wDup1 -> now wDup1 is updated cleanly (no duplicate row)
    const linked = linkPartnerRowToWorker(db, ambiguousRow!.id!, wDup1.id);
    expect(linked.workerId).toBe(wDup1.id);
    expect(linked.matchStatus).toBe('matched');
    const reconsAfterLink = getPartnerReconciliations(db, project.id, '2026-11');
    expect(reconsAfterLink.filter((r) => r.workerId === wDup1.id)).toHaveLength(1);

    // Quick-create worker from NEW-777 -> now included in payroll (total 5 workers)
    const createdRow = quickCreateWorkerFromPartnerRow(db, unknownRow!.id!, {
      fullName: 'Vũ Quốc Khánh',
      factoryCardCode: 'NEW-777',
    });
    expect(createdRow.workerId).not.toBeNull();
    const sheetAfterCreate = getProjectPayrollSheet(db, project.id, '2026-11');
    expect(sheetAfterCreate).toHaveLength(5);
    const khanhRow = sheetAfterCreate.find((r) => r.worker.id === createdRow.workerId)!;
    expect(khanhRow.result.dayQty).toBe(40);
    expect(khanhRow.result.dayPay).toBe(40 * 30_000);
  });

  it('test_switching_daily_to_summary_mode_copies_totals_without_double_counting', () => {
    const db = createTempAppDb();

    const project = saveProject(db, {
      code: 'DA-D',
      name: 'Xưởng Đóng Gói D',
      partnerContact: '',
      defaultAttendanceMode: 'daily',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    saveProjectRateConfig(db, makeHourlyRates(project.id, { workerDayRate: 30_000, nightExtraAllowance: 25_000 }));

    const worker = saveWorker(
      db,
      {
        workerCode: 'CN10',
        fullName: 'Đỗ Văn Sơn',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'D-010', startDate: '2026-01-01' },
    );

    expect(getProjectPeriodState(db, project.id, '2026-11').attendanceMode).toBe('daily');

    upsertProjectDailyAttendance(db, project.id, '2026-11', [
      {
        workerId: worker.id,
        projectId: project.id,
        workDate: '2026-11-02',
        shiftType: 'day',
        dayQty: 8,
        nightQty: 0,
        otNormal: 2,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
      {
        workerId: worker.id,
        projectId: project.id,
        workDate: '2026-11-03',
        shiftType: 'night',
        dayQty: 0,
        nightQty: 8,
        otNormal: 0,
        otWeekend: 1,
        otHoliday: 0,
        note: '',
      },
      {
        workerId: worker.id,
        projectId: project.id,
        workDate: '2026-11-04',
        shiftType: 'off',
        dayQty: 0,
        nightQty: 0,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: 'Nghỉ',
      },
    ]);

    expect(getProjectDailyAttendance(db, project.id, '2026-11')).toHaveLength(3);

    const dailyPayroll = getProjectPayrollSheet(db, project.id, '2026-11');
    expect(dailyPayroll[0].result.dayQty).toBe(8);
    expect(dailyPayroll[0].result.nightQty).toBe(8);
    expect(dailyPayroll[0].result.nightShiftCount).toBe(1);
    expect(dailyPayroll[0].result.workDaysCount).toBe(2);
    expect(dailyPayroll[0].result.otNormal).toBe(2);
    expect(dailyPayroll[0].result.otWeekend).toBe(1);

    // Switch to summary copying from daily
    const state = switchProjectAttendanceMode(db, project.id, '2026-11', 'summary', true);
    expect(state.attendanceMode).toBe('summary');

    const summaries = getProjectSummaryAttendance(db, project.id, '2026-11');
    expect(summaries).toHaveLength(1);
    expect(summaries[0].dayQty).toBe(8);
    expect(summaries[0].nightQty).toBe(8);
    expect(summaries[0].nightShiftCount).toBe(1);
    expect(summaries[0].workDaysCount).toBe(2);
    expect(summaries[0].otNormal).toBe(2);
    expect(summaries[0].otWeekend).toBe(1);

    // Payroll reads ONLY summary now (not daily + summary!)
    const summaryPayroll = getProjectPayrollSheet(db, project.id, '2026-11');
    expect(summaryPayroll[0].result.dayQty).toBe(8);
    expect(summaryPayroll[0].result.nightQty).toBe(8);

    // Updating summary to 12h overrides payroll without mixing in old daily rows
    upsertProjectSummaryAttendance(db, project.id, '2026-11', [
      {
        workerId: worker.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 12,
        nightQty: 4,
        nightShiftCount: 1,
        workDaysCount: 3,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
    ]);
    const updatedPayroll = getProjectPayrollSheet(db, project.id, '2026-11');
    expect(updatedPayroll[0].result.dayQty).toBe(12);
    expect(updatedPayroll[0].result.nightQty).toBe(4);
  });

  it('test_unlock_project_period_preserves_frozen_rates_until_explicit_refresh', () => {
    const db = createTempAppDb();

    const project = saveProject(db, {
      code: 'DA-L',
      name: 'Bộ phận / Dự án L',
      partnerContact: '',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    saveProjectRateConfig(db, makeShiftRates(project.id, { workerDayRate: 240_000, nightExtraAllowance: 0 }));

    const worker = saveWorker(
      db,
      {
        workerCode: 'CN20',
        fullName: 'Bùi Thị Hạnh',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'L-20', startDate: '2026-01-01' },
    );

    upsertProjectSummaryAttendance(db, project.id, '2026-11', [
      {
        workerId: worker.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 20,
        nightQty: 0,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
    ]);

    // Lock 2026-11 at 240k/shift
    const locked = lockProjectPeriod(db, project.id, '2026-11');
    expect(locked.status).toBe('locked');
    expect(getProjectPayrollSheet(db, project.id, '2026-11')[0].result.dayPay).toBe(4_800_000);

    // Change master rate to 270k/shift
    saveProjectRateConfig(db, makeShiftRates(project.id, { workerDayRate: 270_000, nightExtraAllowance: 0 }));

    // Locked period stays completely frozen at 240k
    expect(getProjectPayrollSheet(db, project.id, '2026-11')[0].result.dayUnitRate).toBe(240_000);
    expect(getProjectPayrollSheet(db, project.id, '2026-11')[0].result.dayPay).toBe(4_800_000);

    // Unlock -> STILL frozen at 240k!
    const unlocked = unlockProjectPeriod(db, project.id, '2026-11');
    expect(unlocked.status).toBe('draft');
    const afterUnlock = getProjectPayrollSheet(db, project.id, '2026-11');
    expect(afterUnlock[0].isFromSnapshot).toBe(true);
    expect(afterUnlock[0].result.dayUnitRate).toBe(240_000);
    expect(afterUnlock[0].result.dayPay).toBe(4_800_000);

    // Fixing an attendance typo (20 -> 21 shifts) STILL uses frozen 240k
    upsertProjectSummaryAttendance(db, project.id, '2026-11', [
      {
        workerId: worker.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 21,
        nightQty: 0,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: 'Sửa công',
      },
    ]);
    expect(getProjectPayrollSheet(db, project.id, '2026-11')[0].result.dayPay).toBe(21 * 240_000);

    // Explicit refresh switches to new master rate 270k
    refreshProjectPeriodRates(db, project.id, '2026-11');
    const afterRefresh = getProjectPayrollSheet(db, project.id, '2026-11');
    expect(afterRefresh[0].isFromSnapshot).toBe(false);
    expect(afterRefresh[0].result.dayUnitRate).toBe(270_000);
    expect(afterRefresh[0].result.dayPay).toBe(21 * 270_000);
  });

  it('test_empty_locked_project_period_does_not_leak_new_workers', () => {
    const db = createTempAppDb();

    const project = saveProject(db, {
      code: 'DA-E',
      name: 'Dự án trống',
      partnerContact: '',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    saveProjectRateConfig(db, makeShiftRates(project.id));

    lockProjectPeriod(db, project.id, '2026-10');
    expect(getProjectPayrollSheet(db, project.id, '2026-10')).toEqual([]);

    // Add a worker whose startDate is inside 2026-10
    saveWorker(
      db,
      {
        workerCode: 'CN99',
        fullName: 'Người mới sau khóa',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'E-99', startDate: '2026-10-01' },
    );

    // Still strictly empty because 2026-10 is locked with empty snapshot
    expect(getProjectPayrollSheet(db, project.id, '2026-10')).toEqual([]);
  });

  it('test_project_cost_summary_and_dashboard_aggregates', () => {
    const db = createTempAppDb();

    // Office track setup
    const emp = saveOfficeEmployee(db, makeOfficeEmp({ baseSalary: 10_000_000, kpiBaseAmount: 0 }), []);
    upsertOfficeAttendanceCells(db, '2026-11', [
      {
        employeeId: emp.id,
        workDate: '2026-11-02',
        code: 'X',
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        leaveRequestId: null,
        note: '',
      },
    ]);
    saveOfficePayrollInput(db, {
      employeeId: emp.id,
      month: '2026-11',
      kpiPercent: 0,
      kpiManualAmount: null,
      otherBonus: 0,
      personalIncomeTax: 0,
      otherDeduction: 0,
      note: '',
    });
    createLeaveRequest(db, {
      employeeId: emp.id,
      leaveType: 'annual',
      otherRegimePaid: false,
      startDate: '2026-11-10',
      endDate: '2026-11-10',
      session: 'full',
      reason: 'Việc riêng',
    });

    // Outsourced track setup with nullable partnerNightRate fallback test
    const project = saveProject(db, {
      code: 'DA-COST',
      name: 'Bộ phận / Dự án Cost',
      partnerContact: 'Chị Mai',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    const savedConfig = saveProjectRateConfig(
      db,
      makeShiftRates(project.id, {
        workerDayRate: 250_000,
        nightMarkupPercent: 30,
        nightExtraAllowance: 0,
        partnerDayRate: 350_000,
        partnerNightRate: null, // MUST stay null (NOT 0!)
      }),
    );
    expect(savedConfig.partnerNightRate).toBeNull();
    expect(getProjectRateConfig(db, project.id).partnerNightRate).toBeNull();

    savePartnerColumnMap(db, project.id, {
      sheetName: 'Thang 11',
      headerRow: 2,
      factoryCardCodeCol: 'B',
      fullNameCol: 'C',
      dayQtyCol: 'D',
      nightQtyCol: 'E',
      nightShiftCountCol: null,
      workDaysCountCol: null,
      otNormalCol: 'F',
      otWeekendCol: null,
      otHolidayCol: null,
    });
    expect(listProjects(db)[0].partnerColumnMapJson).toContain('Thang 11');

    const w1 = saveWorker(
      db,
      {
        workerCode: 'CN50',
        fullName: 'Hoàng Minh Đức',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'C-50', startDate: '2026-01-01' },
    );

    upsertProjectSummaryAttendance(db, project.id, '2026-11', [
      {
        workerId: w1.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 10,
        nightQty: 10,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
    ]);

    saveOutsourcedPayrollInput(db, {
      workerId: w1.id,
      projectId: project.id,
      month: '2026-11',
      otherBonus: 200_000,
      otherDeduction: 0,
      note: 'Thưởng sản lượng',
    });

    // Partner import with mismatch (dayQty 12 vs VB 10) and keep resolution use_partner -> drives revenue & dashboard mismatch count
    applyPartnerImportRows(
      db,
      project.id,
      '2026-11',
      [
        {
          rowIndex: 2,
          factoryCardCode: 'C-50',
          partnerName: 'Hoàng Minh Đức',
          dayQty: 12,
          nightQty: 10,
          nightShiftCount: null,
          workDaysCount: null,
          otNormal: 0,
          otWeekend: 0,
          otHoliday: 0,
        },
      ],
      'sum',
    );
    const recon = getPartnerReconciliations(db, project.id, '2026-11')[0];
    updateReconciliationRow(db, { ...recon, resolution: 'use_partner' });

    createAdvance(db, {
      scope: 'outsourced',
      employeeId: null,
      workerId: w1.id,
      projectId: project.id,
      periodMonth: '2026-11',
      advanceDate: '2026-11-12',
      amount: 500_000,
      method: 'bank_transfer',
      note: '',
    });

    const cost1 = saveProjectExtraCost(db, {
      projectId: project.id,
      month: '2026-11',
      category: 'Xe đưa đón',
      description: 'Thuê xe tháng 11',
      amount: 1_500_000,
    });
    const cost2 = saveProjectExtraCost(db, {
      projectId: project.id,
      month: '2026-11',
      category: 'Tạm',
      description: 'Sẽ xóa',
      amount: 300_000,
    });
    expect(listProjectExtraCosts(db, project.id, '2026-11')).toHaveLength(2);
    deleteProjectExtraCost(db, cost2.id);
    expect(listProjectExtraCosts(db, project.id, '2026-11')).toHaveLength(1);
    expect(cost1.amount).toBe(1_500_000);

    const summary = getProjectCostSummary(db, project.id, '2026-11');
    // Worker qty from recon (use_partner): 12 day + 10 night
    // Worker gross: 12*250k (3M) + 10*(250k*1.3=325k) (3.25M) + 200k bonus = 6,450,000
    expect(summary.totalWorkerGross).toBe(6_450_000);
    expect(summary.totalExtraCosts).toBe(1_500_000);
    expect(summary.totalProjectCost).toBe(7_950_000);
    expect(summary.totalAdvance).toBe(500_000);
    expect(summary.totalNetPay).toBe(5_950_000);
    // Revenue: partnerNightRate is null -> fallback to 350k * 1.3 = 455k
    // 12 * 350k (4.2M) + 10 * 455k (4.55M) = 8,750,000
    expect(summary.hasPartnerRates).toBe(true);
    expect(summary.revenue).toBe(8_750_000);
    expect(summary.profit).toBe(800_000);
    expect(summary.marginPercent).toBeCloseTo((800_000 / 8_750_000) * 100, 4);

    // Dashboard aggregates
    const dashboard = getDashboardSummary(db, '2026-11');
    expect(dashboard.officeHeadcount).toBe(1);
    expect(dashboard.outsourcedHeadcount).toBe(1);
    expect(dashboard.outsourcedGrossTotal).toBe(6_450_000);
    expect(dashboard.totalPayrollEstimate).toBe(dashboard.officeGrossTotal + dashboard.outsourcedGrossTotal);
    expect(dashboard.totalAdvances).toBe(500_000);
    expect(dashboard.pendingLeaveRequests).toBe(1);
    expect(dashboard.mismatchedReconciliations).toBe(1);
    expect(dashboard.mismatchedProjectsPreview).toEqual([
      {
        projectId: project.id,
        projectCode: 'DA-COST',
        projectName: 'Bộ phận / Dự án Cost',
        mismatchCount: 1,
      },
    ]);
    expect(dashboard.projectCosts).toHaveLength(1);
    expect(dashboard.projectCosts[0].totalProjectCost).toBe(7_950_000);

    // Batch worker import sanity
    const imported = importWorkersBatch(db, project.id, [
      { fullName: 'Trương Văn A', factoryCardCode: 'IMP-1' },
      { fullName: 'Trương Văn B', factoryCardCode: 'IMP-2' },
    ]);
    expect(imported.created).toBe(2);
    expect(listWorkers(db, { projectId: project.id })).toHaveLength(3);
  });

  it('test_duplicate_card_code_sum_and_keep_separate_policies', () => {
    const db = createTempAppDb();

    const project = saveProject(db, {
      code: 'DA-DUP',
      name: 'Dự án Trùng Thẻ',
      partnerContact: '',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    saveProjectRateConfig(db, makeShiftRates(project.id));

    const w1 = saveWorker(
      db,
      {
        workerCode: 'CN60',
        fullName: 'Phan Văn K',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'DUP-CARD', startDate: '2026-01-01' },
    );

    upsertProjectSummaryAttendance(db, project.id, '2026-11', [
      {
        workerId: w1.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 15,
        nightQty: 0,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
    ]);

    const dupRows = [
      {
        rowIndex: 2,
        factoryCardCode: 'dup-card',
        partnerName: 'Phan Văn K',
        dayQty: 10,
        nightQty: 0,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
      },
      {
        rowIndex: 3,
        factoryCardCode: ' DUP-CARD ',
        partnerName: 'Phan Văn K',
        dayQty: 5,
        nightQty: 0,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
      },
    ];

    const summed = applyPartnerImportRows(db, project.id, '2026-11', dupRows, 'sum');
    expect(summed).toHaveLength(1);
    expect(summed[0].partnerDayQty).toBe(15);
    expect(summed[0].matchStatus).toBe('matched');

    const separate = applyPartnerImportRows(db, project.id, '2026-11', dupRows, 'keep_separate');
    expect(separate).toHaveLength(2);
    // Only 1 row linked to w1; extra row flagged only_partner to prevent double-paying
    expect(separate.filter((r) => r.workerId === w1.id)).toHaveLength(1);
    expect(separate.filter((r) => r.matchStatus === 'only_partner')).toHaveLength(1);
    expect(getProjectPayrollSheet(db, project.id, '2026-11')).toHaveLength(1);
  });

  it('test_link_partner_row_rejects_overwriting_existing_non_only_vb_row', () => {
    const db = createTempAppDb();

    const project = saveProject(db, {
      code: 'DA-LNK',
      name: 'Dự án Chống Ghi Đè',
      partnerContact: '',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    saveProjectRateConfig(db, makeShiftRates(project.id));

    const w1 = saveWorker(
      db,
      {
        workerCode: 'CN70',
        fullName: 'Đặng Văn Bảo',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'BLK-01', startDate: '2026-01-01' },
    );

    upsertProjectSummaryAttendance(db, project.id, '2026-11', [
      {
        workerId: w1.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 12,
        nightQty: 0,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
    ]);

    const rows = applyPartnerImportRows(
      db,
      project.id,
      '2026-11',
      [
        {
          rowIndex: 2,
          factoryCardCode: 'BLK-01',
          partnerName: 'Đặng Văn Bảo',
          dayQty: 10,
          nightQty: 0,
          nightShiftCount: null,
          workDaysCount: null,
          otNormal: 0,
          otWeekend: 0,
          otHoliday: 0,
        },
        {
          rowIndex: 3,
          factoryCardCode: 'BLK-01',
          partnerName: 'Đặng Văn Bảo',
          dayQty: 3,
          nightQty: 0,
          nightShiftCount: null,
          workDaysCount: null,
          otNormal: 0,
          otWeekend: 0,
          otHoliday: 0,
        },
      ],
      'keep_separate',
    );

    const matchedOrMismatch = rows.find((r) => r.workerId === w1.id)!;
    const dupOnlyPartner = rows.find((r) => r.matchStatus === 'only_partner')!;
    expect(matchedOrMismatch.partnerDayQty).toBe(10);

    // Must throw instead of silently deleting matchedOrMismatch!
    expect(() => linkPartnerRowToWorker(db, dupOnlyPartner.id!, w1.id)).toThrow(
      /đã có dòng đối chiếu đối tác khác/i,
    );

    const after = getPartnerReconciliations(db, project.id, '2026-11');
    expect(after).toHaveLength(2);
    expect(after.find((r) => r.id === matchedOrMismatch.id)!.partnerDayQty).toBe(10);
    expect(after.find((r) => r.id === dupOnlyPartner.id)!.workerId).toBeNull();
  });

  it('test_quick_create_worker_rejects_already_linked_row', () => {
    const db = createTempAppDb();

    const project = saveProject(db, {
      code: 'DA-QC',
      name: 'Dự án QuickCreate',
      partnerContact: '',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    saveProjectRateConfig(db, makeShiftRates(project.id));

    const w1 = saveWorker(
      db,
      {
        workerCode: 'CN71',
        fullName: 'Ngô Thị Hằng',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'QC-01', startDate: '2026-01-01' },
    );

    const rows = applyPartnerImportRows(
      db,
      project.id,
      '2026-11',
      [
        {
          rowIndex: 2,
          factoryCardCode: 'QC-01',
          partnerName: 'Ngô Thị Hằng',
          dayQty: 10,
          nightQty: 0,
          nightShiftCount: null,
          workDaysCount: null,
          otNormal: 0,
          otWeekend: 0,
          otHoliday: 0,
        },
      ],
      'sum',
    );
    expect(rows[0].workerId).toBe(w1.id);

    expect(() =>
      quickCreateWorkerFromPartnerRow(db, rows[0].id!, { fullName: 'Trùng lặp' }),
    ).toThrow(/đã được gắn với công nhân/i);
    expect(listWorkers(db)).toHaveLength(1);
  });

  it('test_save_project_extra_cost_checks_persisted_row_lock_state', () => {
    const db = createTempAppDb();

    const lockedProject = saveProject(db, {
      code: 'DA-EC1',
      name: 'Dự án Đã Khóa',
      partnerContact: '',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    const openProject = saveProject(db, {
      code: 'DA-EC2',
      name: 'Dự án Đang Mở',
      partnerContact: '',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    saveProjectRateConfig(db, makeShiftRates(lockedProject.id));
    saveProjectRateConfig(db, makeShiftRates(openProject.id));

    const cost = saveProjectExtraCost(db, {
      projectId: lockedProject.id,
      month: '2026-10',
      category: 'Xe',
      description: 'Chi phí tháng 10',
      amount: 1_000_000,
    });
    lockProjectPeriod(db, lockedProject.id, '2026-10');

    // Attempt updating locked row while passing an unlocked (projectId, month)
    expect(() =>
      saveProjectExtraCost(db, {
        id: cost.id,
        projectId: openProject.id,
        month: '2026-11',
        category: 'Xe',
        description: 'Ghi đè trái phép',
        amount: 9_999_999,
      }),
    ).toThrow(/đã chốt/i);

    const persisted = listProjectExtraCosts(db, lockedProject.id, '2026-10');
    expect(persisted).toHaveLength(1);
    expect(persisted[0].amount).toBe(1_000_000);
  });

  it('test_project_cost_summary_uses_consistent_frozen_project_rates_after_relock_without_refresh', () => {
    const db = createTempAppDb();

    const project = saveProject(db, {
      code: 'DA-FRZ',
      name: 'Dự án Đóng Băng',
      partnerContact: '',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: '',
    });
    saveProjectRateConfig(
      db,
      makeShiftRates(project.id, {
        workerDayRate: 200_000,
        nightExtraAllowance: 0,
        partnerDayRate: 300_000,
        partnerNightRate: null,
      }),
    );

    const wOld = saveWorker(
      db,
      {
        workerCode: 'CN90',
        fullName: 'Lý Văn Cũ',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'F-90', startDate: '2026-01-01' },
    );
    upsertProjectSummaryAttendance(db, project.id, '2026-11', [
      {
        workerId: wOld.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 10,
        nightQty: 0,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
    ]);

    // Initial lock with partnerDayRate = 300k
    lockProjectPeriod(db, project.id, '2026-11');

    // Change master partnerDayRate to 500k
    saveProjectRateConfig(
      db,
      makeShiftRates(project.id, {
        workerDayRate: 250_000,
        nightExtraAllowance: 0,
        partnerDayRate: 500_000,
        partnerNightRate: null,
      }),
    );

    // Unlock without refreshing rates, add a new worker (lower worker_id wouldn't happen, verify snapshot consistency!)
    unlockProjectPeriod(db, project.id, '2026-11');
    const wNew = saveWorker(
      db,
      {
        workerCode: 'CN01-NEW',
        fullName: 'Lý Văn Mới',
        phone: '',
        citizenId: '',
        bankAccount: '',
        bankName: '',
        status: 'active',
        note: '',
      },
      { projectId: project.id, factoryCardCode: 'F-01', startDate: '2026-11-01' },
    );
    upsertProjectSummaryAttendance(db, project.id, '2026-11', [
      {
        workerId: wNew.id,
        projectId: project.id,
        month: '2026-11',
        dayQty: 5,
        nightQty: 0,
        nightShiftCount: null,
        workDaysCount: null,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      },
    ]);

    // Re-lock without explicit refresh
    lockProjectPeriod(db, project.id, '2026-11');

    // Both snapshots MUST share frozen partnerDayRate = 300k -> revenue = (10 + 5) * 300k = 4,500,000
    const summary = getProjectCostSummary(db, project.id, '2026-11');
    expect(summary.revenue).toBe(4_500_000);

    // Verify both rows stored the exact same frozen projectRates.partnerDayRate = 300k
    const snapRows = db
      .getRawDb()
      .prepare(
        `SELECT worker_id, rates_json FROM outsourced_payroll_snapshots
         WHERE project_id = ? AND month = ?
         ORDER BY created_at ASC, worker_id ASC`,
      )
      .all(project.id, '2026-11') as unknown as Array<{ worker_id: number; rates_json: string }>;
    expect(snapRows).toHaveLength(2);
    for (const s of snapRows) {
      const parsed = JSON.parse(s.rates_json) as { projectRates: ProjectRateConfig };
      expect(parsed.projectRates.partnerDayRate).toBe(300_000);
    }
  });
});
