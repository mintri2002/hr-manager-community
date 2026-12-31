import { isWorkingDay, listMonthDates } from '../../shared/date-utils';
import { createAdvance } from './advances-repo';
import type { AppDatabase } from './database';
import {
  approveLeaveRequest,
  createLeaveRequest,
  fillOfficeAttendanceDefaults,
  getOrCreatePayrollPeriod,
  saveAnnualLeaveBalance,
  saveOfficeEmployee,
  saveOfficePayrollInput,
  upsertOfficeAttendanceCells,
} from './office-repo';
import {
  applyPartnerImportRows,
  saveProject,
  saveProjectExtraCost,
  saveProjectRateConfig,
  saveWorker,
  upsertProjectSummaryAttendance,
} from './outsourced-repo';
import { getSettings, saveSettings } from './settings-repo';

/**
 * All 20 business tables in FK-safe deletion order.
 * `app_settings` is intentionally excluded so user settings (e.g. backupDir) survive clear.
 */
const BUSINESS_TABLES_DELETE_ORDER = [
  'salary_advances',
  'partner_reconciliations',
  'outsourced_payroll_snapshots',
  'outsourced_payroll_inputs',
  'outsourced_attendance_daily',
  'outsourced_attendance_summary',
  'project_extra_costs',
  'project_period_states',
  'project_rate_configs',
  'worker_project_assignments',
  'outsourced_workers',
  'projects',
  'office_payroll_snapshots',
  'office_payroll_inputs',
  'office_attendance_daily',
  'leave_requests',
  'annual_leave_balances',
  'office_employee_allowances',
  'office_employees',
  'payroll_periods',
] as const;

function currentYearMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function clearAllBusinessData(appDb: AppDatabase): void {
  appDb.transaction(() => {
    const raw = appDb.getRawDb();
    for (const table of BUSINESS_TABLES_DELETE_ORDER) {
      raw.exec(`DELETE FROM ${table}`);
    }
    saveSettings(appDb, { demoDataLoaded: false });
  });
  appDb.markDirty();
}

export function seedDemoData(appDb: AppDatabase, month?: string): void {
  const targetMonth = month ?? currentYearMonth();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(targetMonth)) {
    throw new Error(`Kỳ lương không hợp lệ (${targetMonth}). Định dạng đúng là YYYY-MM.`);
  }
  const year = Number(targetMonth.slice(0, 4));
  const startOfMonth = `${targetMonth}-01`;
  const midMonth = `${targetMonth}-15`;

  appDb.transaction(() => {
    const raw = appDb.getRawDb();
    const existingDemo = raw
      .prepare(
        `SELECT 1 FROM office_employees WHERE employee_code = 'NV-001'
         UNION ALL
         SELECT 1 FROM projects WHERE code = 'DA-MAU-01'
         UNION ALL
         SELECT 1 FROM outsourced_workers WHERE worker_code = 'CN-MAU-01'
         LIMIT 1`,
      )
      .get();
    if (existingDemo) {
      throw new Error(
        'Dữ liệu mẫu đã tồn tại. Vui lòng xóa dữ liệu hiện tại trước khi nạp lại bộ mẫu.',
      );
    }

    const schedule = getSettings(appDb).workSchedule;
    const workingDates = listMonthDates(targetMonth).filter((d) => isWorkingDay(d, schedule));
    const leaveApprovedStart = workingDates[4] ?? startOfMonth;
    const leaveApprovedEnd = workingDates[5] ?? leaveApprovedStart;
    const leavePendingDate = workingDates[12] ?? workingDates[workingDates.length - 1] ?? midMonth;
    const otDate1 = workingDates[2] ?? startOfMonth;
    const lateDate = workingDates[7] ?? startOfMonth;

    // 1. Office Payroll Period
    getOrCreatePayrollPeriod(appDb, targetMonth);

    // 2. Office Employees (4 sample records clearly tagged [MẪU])
    const emp1 = saveOfficeEmployee(appDb, {
      employeeCode: 'NV-001',
      fullName: '[MẪU] Nguyễn Minh Anh',
      department: 'Phòng Nhân sự',
      position: 'Chuyên viên Nhân sự',
      phone: '0901112201',
      citizenId: '079095001001',
      bankAccount: '19030011223301',
      bankName: 'Techcombank',
      startDate: `${year - 1}-03-01`,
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
      allowances: [
        { name: 'Ăn trưa', amount: 730_000, calcBasis: 'work_days' },
        { name: 'Xăng xe', amount: 500_000, calcBasis: 'work_days' },
        { name: 'Điện thoại', amount: 300_000, calcBasis: 'fixed' },
      ],
      note: 'Dữ liệu minh họa [MẪU]',
    });

    const emp2 = saveOfficeEmployee(appDb, {
      employeeCode: 'NV-002',
      fullName: '[MẪU] Trần Quốc Bảo',
      department: 'Phòng Kinh doanh',
      position: 'Trưởng nhóm Kinh doanh',
      phone: '0901112202',
      citizenId: '079092001002',
      bankAccount: '19030011223302',
      bankName: 'Vietcombank',
      startDate: `${year - 2}-01-15`,
      endDate: null,
      status: 'active',
      baseSalary: 18_000_000,
      insuranceSalary: 8_000_000,
      insuranceEnabled: true,
      bhxhRate: 8,
      bhytRate: 1.5,
      bhtnRate: 1,
      fixedDeduction: 50_000,
      kpiMode: 'percent',
      kpiBaseAmount: 5_000_000,
      annualLeaveQuota: 12,
      allowances: [
        { name: 'Ăn trưa', amount: 730_000, calcBasis: 'work_days' },
        { name: 'Phụ cấp chức vụ', amount: 1_500_000, calcBasis: 'fixed' },
      ],
      note: 'Dữ liệu minh họa [MẪU]',
    });

    const emp3 = saveOfficeEmployee(appDb, {
      employeeCode: 'NV-003',
      fullName: '[MẪU] Lê Thị Thu Hà',
      department: 'Phòng Kế toán',
      position: 'Kế toán tổng hợp',
      phone: '0901112203',
      citizenId: '079094001003',
      bankAccount: '19030011223303',
      bankName: 'ACB',
      startDate: `${year - 1}-06-10`,
      endDate: null,
      status: 'active',
      baseSalary: 14_000_000,
      insuranceSalary: 7_000_000,
      insuranceEnabled: true,
      bhxhRate: 8,
      bhytRate: 1.5,
      bhtnRate: 1,
      fixedDeduction: 0,
      kpiMode: 'manual',
      kpiBaseAmount: 0,
      annualLeaveQuota: 12,
      allowances: [
        { name: 'Ăn trưa', amount: 730_000, calcBasis: 'work_days' },
        { name: 'Điện thoại', amount: 200_000, calcBasis: 'fixed' },
      ],
      note: 'Dữ liệu minh họa [MẪU]',
    });

    const emp4 = saveOfficeEmployee(appDb, {
      employeeCode: 'NV-004',
      fullName: '[MẪU] Phạm Hoàng Nam',
      department: 'Phòng Vận hành',
      position: 'Điều phối viên dự án',
      phone: '0901112204',
      citizenId: '079098001004',
      bankAccount: '19030011223304',
      bankName: 'MB Bank',
      startDate: `${targetMonth}-01`,
      endDate: null,
      status: 'probation',
      baseSalary: 9_000_000,
      insuranceSalary: 0,
      insuranceEnabled: false,
      bhxhRate: 8,
      bhytRate: 1.5,
      bhtnRate: 1,
      fixedDeduction: 0,
      kpiMode: 'manual',
      kpiBaseAmount: 0,
      annualLeaveQuota: 12,
      allowances: [
        { name: 'Ăn trưa', amount: 730_000, calcBasis: 'work_days' },
        { name: 'Xăng xe', amount: 400_000, calcBasis: 'work_days' },
      ],
      note: 'Nhân sự thử việc minh họa [MẪU]',
    });

    // 3. Office Attendance + Annual Leave Balances + Leave Requests
    fillOfficeAttendanceDefaults(appDb, targetMonth, schedule);

    upsertOfficeAttendanceCells(appDb, targetMonth, [
      {
        employeeId: emp1.id,
        workDate: otDate1,
        code: 'X',
        otNormal: 2,
        otWeekend: 0,
        otHoliday: 0,
        leaveRequestId: null,
        note: '[MẪU] Tăng ca chốt bảng công',
      },
      {
        employeeId: emp4.id,
        workDate: lateDate,
        code: 'M',
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        leaveRequestId: null,
        note: '[MẪU] Đi muộn 15 phút',
      },
    ]);

    saveAnnualLeaveBalance(appDb, {
      employeeId: emp1.id,
      year,
      carryOverDays: 2,
      annualQuotaDays: 12,
      adjustmentDays: 0,
      adjustmentNote: '',
    });
    saveAnnualLeaveBalance(appDb, {
      employeeId: emp2.id,
      year,
      carryOverDays: 1,
      annualQuotaDays: 12,
      adjustmentDays: 1,
      adjustmentNote: '[MẪU] Cộng phép thâm niên',
    });
    saveAnnualLeaveBalance(appDb, {
      employeeId: emp3.id,
      year,
      carryOverDays: 3,
      annualQuotaDays: 12,
      adjustmentDays: 0,
      adjustmentNote: '',
    });
    saveAnnualLeaveBalance(appDb, {
      employeeId: emp4.id,
      year,
      carryOverDays: 0,
      annualQuotaDays: 12,
      adjustmentDays: 0,
      adjustmentNote: '',
    });

    const approvedLeave = createLeaveRequest(appDb, {
      employeeId: emp1.id,
      leaveType: 'annual',
      startDate: leaveApprovedStart,
      endDate: leaveApprovedEnd,
      session: 'full',
      reason: '[MẪU] Nghỉ phép việc gia đình',
    });
    approveLeaveRequest(appDb, approvedLeave.id, 'overwrite', true);

    createLeaveRequest(appDb, {
      employeeId: emp3.id,
      leaveType: 'annual',
      startDate: leavePendingDate,
      endDate: leavePendingDate,
      session: 'morning',
      reason: '[MẪU] Xin nghỉ buổi sáng đi khám sức khỏe',
    });

    // 4. Office Payroll Inputs & Advance
    saveOfficePayrollInput(appDb, {
      employeeId: emp1.id,
      month: targetMonth,
      kpiPercent: 95,
      kpiManualAmount: null,
      otherBonus: 300_000,
      personalIncomeTax: 0,
      otherDeduction: 0,
      note: '[MẪU] Đạt tiến độ tuyển dụng',
    });
    saveOfficePayrollInput(appDb, {
      employeeId: emp2.id,
      month: targetMonth,
      kpiPercent: 105,
      kpiManualAmount: null,
      otherBonus: 1_000_000,
      personalIncomeTax: 450_000,
      otherDeduction: 0,
      note: '[MẪU] Vượt chỉ tiêu doanh số',
    });
    saveOfficePayrollInput(appDb, {
      employeeId: emp3.id,
      month: targetMonth,
      kpiPercent: 0,
      kpiManualAmount: 1_500_000,
      otherBonus: 0,
      personalIncomeTax: 0,
      otherDeduction: 0,
      note: '[MẪU] Thưởng KPI quyết toán quý',
    });

    createAdvance(appDb, {
      scope: 'office',
      employeeId: emp2.id,
      workerId: null,
      projectId: null,
      periodMonth: targetMonth,
      advanceDate: midMonth,
      amount: 2_000_000,
      method: 'bank_transfer',
      note: '[MẪU] Tạm ứng giữa tháng',
    });

    // 5. Outsourced Track — Project 1 (shift mode)
    const projectShift = saveProject(appDb, {
      code: 'DA-MAU-01',
      name: '[MẪU] Bộ phận Sản xuất A (Theo ca)',
      partnerContact: 'Anh Hùng — Phòng HCNS',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: 'Dự án tính lương theo ca [MẪU]',
    });

    saveProjectRateConfig(appDb, {
      projectId: projectShift.id,
      calcMode: 'shift',
      hoursPerShift: 8,
      workerDayRate: 280_000,
      nightMode: 'fixed_rate',
      workerNightRate: 360_000,
      nightMarkupPercent: 30,
      nightExtraAllowance: 30_000,
      otRateNormal: 1.5,
      otRateWeekend: 2.0,
      otRateHoliday: 3.0,
      partnerDayRate: 340_000,
      partnerNightRate: 430_000,
      partnerOtRateNormal: null,
      partnerOtRateWeekend: null,
      partnerOtRateHoliday: null,
      defaultDeduction: 0,
      allowances: [
        {
          id: 'allow-sv-cc',
          name: 'Chuyên cần',
          type: 'attendance_bonus',
          amount: 500_000,
          minDays: 22,
        },
        {
          id: 'allow-sv-meal',
          name: 'Phụ cấp ăn ca',
          type: 'per_work_day',
          amount: 25_000,
        },
      ],
    });

    const w1 = saveWorker(
      appDb,
      {
        workerCode: 'CN-MAU-01',
        fullName: '[MẪU] Nguyễn Văn Tuấn',
        phone: '0912000101',
        citizenId: '079090002001',
        bankAccount: '01234567801',
        bankName: 'VietinBank',
        status: 'active',
        note: '[MẪU]',
      },
      {
        projectId: projectShift.id,
        factoryCardCode: 'SV-001',
        startDate: `${year}-01-01`,
      },
    );

    const w2 = saveWorker(
      appDb,
      {
        workerCode: 'CN-MAU-02',
        fullName: '[MẪU] Phạm Thị Lan',
        phone: '0912000102',
        citizenId: '079093002002',
        bankAccount: '01234567802',
        bankName: 'Agribank',
        status: 'active',
        note: '[MẪU]',
      },
      {
        projectId: projectShift.id,
        factoryCardCode: 'SV-002',
        startDate: `${year}-01-01`,
      },
    );

    const w3 = saveWorker(
      appDb,
      {
        workerCode: 'CN-MAU-03',
        fullName: '[MẪU] Hoàng Văn Đức',
        phone: '0912000103',
        citizenId: '079091002003',
        bankAccount: '01234567803',
        bankName: 'BIDV',
        status: 'active',
        note: '[MẪU]',
      },
      {
        projectId: projectShift.id,
        factoryCardCode: 'SV-003',
        startDate: `${year}-01-01`,
      },
    );

    upsertProjectSummaryAttendance(appDb, projectShift.id, targetMonth, [
      {
        workerId: w1.id,
        projectId: projectShift.id,
        month: targetMonth,
        dayQty: 18,
        nightQty: 6,
        nightShiftCount: 6,
        workDaysCount: 24,
        otNormal: 12,
        otWeekend: 4,
        otHoliday: 0,
        note: '[MẪU] Đủ chuyên cần',
      },
      {
        workerId: w2.id,
        projectId: projectShift.id,
        month: targetMonth,
        dayQty: 20,
        nightQty: 2,
        nightShiftCount: 2,
        workDaysCount: 22,
        otNormal: 8,
        otWeekend: 0,
        otHoliday: 0,
        note: '[MẪU] Chênh lệch OT với đối tác',
      },
      {
        workerId: w3.id,
        projectId: projectShift.id,
        month: targetMonth,
        dayQty: 16,
        nightQty: 0,
        nightShiftCount: 0,
        workDaysCount: 16,
        otNormal: 4,
        otWeekend: 0,
        otHoliday: 0,
        note: '[MẪU] Dưới ngưỡng chuyên cần',
      },
    ]);

    applyPartnerImportRows(
      appDb,
      projectShift.id,
      targetMonth,
      [
        {
          rowIndex: 2,
          factoryCardCode: 'SV-001',
          partnerName: 'Nguyễn Văn Tuấn',
          dayQty: 18,
          nightQty: 6,
          nightShiftCount: 6,
          workDaysCount: 24,
          otNormal: 12,
          otWeekend: 4,
          otHoliday: 0,
        },
        {
          rowIndex: 3,
          factoryCardCode: 'SV-002',
          partnerName: 'Phạm Thị Lan',
          dayQty: 19,
          nightQty: 2,
          nightShiftCount: 2,
          workDaysCount: 21,
          otNormal: 6,
          otWeekend: 0,
          otHoliday: 0,
        },
        {
          rowIndex: 4,
          factoryCardCode: 'SV-999',
          partnerName: '[MẪU] Công nhân mới từ đối tác',
          dayQty: 5,
          nightQty: 0,
          nightShiftCount: 0,
          workDaysCount: 5,
          otNormal: 0,
          otWeekend: 0,
          otHoliday: 0,
        },
      ],
      'keep_separate',
    );

    createAdvance(appDb, {
      scope: 'outsourced',
      employeeId: null,
      workerId: w1.id,
      projectId: projectShift.id,
      periodMonth: targetMonth,
      advanceDate: midMonth,
      amount: 1_500_000,
      method: 'cash',
      note: '[MẪU] Ứng đợt 1 bộ phận Sản xuất A',
    });

    saveProjectExtraCost(appDb, {
      projectId: projectShift.id,
      month: targetMonth,
      category: 'Xe đưa đón',
      description: '[MẪU] Chi phí xe đưa đón công nhân trong tháng',
      amount: 6_000_000,
    });

    // 6. Outsourced Track — Project 2 (hourly mode)
    const projectHourly = saveProject(appDb, {
      code: 'DA-MAU-02',
      name: '[MẪU] Bộ phận Kho vận B (Theo giờ)',
      partnerContact: 'Chị Mai — Điều phối kho',
      defaultAttendanceMode: 'summary',
      status: 'active',
      partnerColumnMapJson: null,
      note: 'Dự án tính lương theo giờ [MẪU]',
    });

    saveProjectRateConfig(appDb, {
      projectId: projectHourly.id,
      calcMode: 'hourly',
      hoursPerShift: 8,
      workerDayRate: 32_000,
      nightMode: 'percent_markup',
      workerNightRate: 0,
      nightMarkupPercent: 30,
      nightExtraAllowance: 25_000,
      otRateNormal: 1.5,
      otRateWeekend: 2.0,
      otRateHoliday: 3.0,
      partnerDayRate: 40_000,
      partnerNightRate: null,
      partnerOtRateNormal: null,
      partnerOtRateWeekend: null,
      partnerOtRateHoliday: null,
      defaultDeduction: 50_000,
      allowances: [
        {
          id: 'allow-ap-cc',
          name: 'Chuyên cần',
          type: 'attendance_bonus',
          amount: 400_000,
          minDays: 20,
        },
        {
          id: 'allow-ap-travel',
          name: 'Hỗ trợ đi lại',
          type: 'fixed_monthly',
          amount: 300_000,
        },
      ],
    });

    const w4 = saveWorker(
      appDb,
      {
        workerCode: 'CN-MAU-04',
        fullName: '[MẪU] Võ Thanh Tùng',
        phone: '0912000201',
        citizenId: '079094002004',
        bankAccount: '01234567901',
        bankName: 'VPBank',
        status: 'active',
        note: '[MẪU]',
      },
      {
        projectId: projectHourly.id,
        factoryCardCode: 'AP-101',
        startDate: `${year}-02-01`,
      },
    );

    const w5 = saveWorker(
      appDb,
      {
        workerCode: 'CN-MAU-05',
        fullName: '[MẪU] Đặng Thị Mai',
        phone: '0912000202',
        citizenId: '079096002005',
        bankAccount: '01234567902',
        bankName: 'Sacombank',
        status: 'active',
        note: '[MẪU]',
      },
      {
        projectId: projectHourly.id,
        factoryCardCode: 'AP-102',
        startDate: `${year}-02-01`,
      },
    );

    const w6 = saveWorker(
      appDb,
      {
        workerCode: 'CN-MAU-06',
        fullName: '[MẪU] Bùi Minh Quân',
        phone: '0912000203',
        citizenId: '079095002006',
        bankAccount: '01234567903',
        bankName: 'MB Bank',
        status: 'active',
        note: '[MẪU]',
      },
      {
        projectId: projectHourly.id,
        factoryCardCode: 'AP-103',
        startDate: `${year}-02-01`,
      },
    );

    upsertProjectSummaryAttendance(appDb, projectHourly.id, targetMonth, [
      {
        workerId: w4.id,
        projectId: projectHourly.id,
        month: targetMonth,
        dayQty: 144,
        nightQty: 32,
        nightShiftCount: 4,
        workDaysCount: 22,
        otNormal: 10,
        otWeekend: 8,
        otHoliday: 0,
        note: '[MẪU] Theo giờ — khớp đối tác',
      },
      {
        workerId: w5.id,
        projectId: projectHourly.id,
        month: targetMonth,
        dayQty: 128,
        nightQty: 16,
        nightShiftCount: 2,
        workDaysCount: 18,
        otNormal: 6,
        otWeekend: 0,
        otHoliday: 0,
        note: '[MẪU] Theo giờ — lệch giờ ngày',
      },
      {
        workerId: w6.id,
        projectId: projectHourly.id,
        month: targetMonth,
        dayQty: 160,
        nightQty: 0,
        nightShiftCount: 0,
        workDaysCount: 20,
        otNormal: 4,
        otWeekend: 0,
        otHoliday: 0,
        note: '[MẪU] Chỉ có ở nội bộ',
      },
    ]);

    applyPartnerImportRows(
      appDb,
      projectHourly.id,
      targetMonth,
      [
        {
          rowIndex: 2,
          factoryCardCode: 'AP-101',
          partnerName: 'Võ Thanh Tùng',
          dayQty: 144,
          nightQty: 32,
          nightShiftCount: 4,
          workDaysCount: 22,
          otNormal: 10,
          otWeekend: 8,
          otHoliday: 0,
        },
        {
          rowIndex: 3,
          factoryCardCode: 'AP-102',
          partnerName: 'Đặng Thị Mai',
          dayQty: 136,
          nightQty: 16,
          nightShiftCount: 2,
          workDaysCount: 19,
          otNormal: 6,
          otWeekend: 0,
          otHoliday: 0,
        },
      ],
      'keep_separate',
    );

    createAdvance(appDb, {
      scope: 'outsourced',
      employeeId: null,
      workerId: w5.id,
      projectId: projectHourly.id,
      periodMonth: targetMonth,
      advanceDate: midMonth,
      amount: 1_000_000,
      method: 'bank_transfer',
      note: '[MẪU] Ứng lương kho An Phú',
    });

    saveProjectExtraCost(appDb, {
      projectId: projectHourly.id,
      month: targetMonth,
      category: 'Bảo hộ lao động',
      description: '[MẪU] Đồng phục và giày bảo hộ đợt mới',
      amount: 1_500_000,
    });

    saveSettings(appDb, { demoDataLoaded: true });
  });
}
