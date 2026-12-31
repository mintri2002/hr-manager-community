import { describe, expect, it } from 'vitest';
import {
  calculateOfficePayroll,
  calculateOutsourcedPayroll,
  calculateProjectCostSummary,
  resolveEffectiveProjectRates,
  roundMoney,
  summarizeOfficeAttendance,
} from '../../src/shared/payroll-engine';
import {
  DEFAULT_APP_SETTINGS,
  type OfficeAttendanceCode,
  type OfficeAttendanceRow,
  type OfficeEmployee,
  type ProjectRateConfig,
} from '../../src/shared/types';

function makeOfficeRows(
  employeeId: number,
  codes: OfficeAttendanceCode[],
  ot?: { otNormal?: number; otWeekend?: number; otHoliday?: number },
): OfficeAttendanceRow[] {
  return codes.map((code, idx) => ({
    employeeId,
    workDate: `2026-12-${String(idx + 1).padStart(2, '0')}`,
    code,
    otNormal: idx === 0 ? (ot?.otNormal ?? 0) : 0,
    otWeekend: idx === 0 ? (ot?.otWeekend ?? 0) : 0,
    otHoliday: idx === 0 ? (ot?.otHoliday ?? 0) : 0,
    leaveRequestId: null,
    note: '',
  }));
}

function makeBaseEmployee(overrides: Partial<OfficeEmployee> = {}): OfficeEmployee {
  return {
    id: 1,
    employeeCode: 'VP001',
    fullName: 'Nguyễn Văn A',
    department: 'Kế toán',
    position: 'Nhân viên',
    phone: '',
    citizenId: '',
    bankAccount: '',
    bankName: '',
    startDate: '2026-01-01',
    endDate: null,
    status: 'active',
    baseSalary: 10000000,
    insuranceSalary: 5000000,
    insuranceEnabled: true,
    bhxhRate: 8,
    bhytRate: 1.5,
    bhtnRate: 1,
    fixedDeduction: 0,
    kpiMode: 'percent',
    kpiBaseAmount: 2000000,
    annualLeaveQuota: 12,
    allowances: [
      { name: 'Ăn trưa', amount: 780000, calcBasis: 'work_days' },
      { name: 'Chuyên cần VP', amount: 520000, calcBasis: 'paid_days' },
      { name: 'Điện thoại', amount: 300000, calcBasis: 'fixed' },
    ],
    note: '',
    ...overrides,
  };
}

function makeBaseProjectRates(overrides: Partial<ProjectRateConfig> = {}): ProjectRateConfig {
  return {
    projectId: 10,
    calcMode: 'shift',
    hoursPerShift: 8,
    workerDayRate: 240000,
    nightMode: 'fixed_rate',
    workerNightRate: 300000,
    nightMarkupPercent: 30,
    nightExtraAllowance: 20000,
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

describe('payroll-engine', () => {
  it('test_office_full_month_with_leave_and_kpi_percent', () => {
    const employee = makeBaseEmployee();
    const codes: OfficeAttendanceCode[] = [
      ...Array<OfficeAttendanceCode>(22).fill('X'),
      ...Array<OfficeAttendanceCode>(2).fill('P'),
      'L',
      'CD',
    ];
    const attendance = summarizeOfficeAttendance(makeOfficeRows(employee.id, codes));

    const resultStep1 = calculateOfficePayroll({
      employee,
      month: '2026-12',
      standardDays: 26,
      attendance,
      input: {
        employeeId: employee.id,
        month: '2026-12',
        kpiPercent: 80,
        kpiManualAmount: null,
        otherBonus: 0,
        personalIncomeTax: 0,
        otherDeduction: 0,
        note: '',
      },
      totalAdvance: 1000000,
      settings: { ...DEFAULT_APP_SETTINGS, roundingStep: 1 },
    });

    expect(resultStep1.workDays).toBe(22);
    expect(resultStep1.leaveDays).toBe(2);
    expect(resultStep1.holidayDays).toBe(2);
    expect(resultStep1.paidDays).toBe(26);
    expect(resultStep1.basePay).toBe(10000000);
    // Lunch (work_days): 780000 * 22 / 26 = 660000
    // Paid_days allowance: 520000 * 26 / 26 = 520000
    // Fixed allowance: 300000
    expect(resultStep1.allowanceItems[0].amount).toBe(660000);
    expect(resultStep1.allowanceItems[1].amount).toBe(520000);
    expect(resultStep1.allowanceItems[2].amount).toBe(300000);
    expect(resultStep1.totalAllowances).toBe(1480000);
    // KPI 80% of 2,000,000 = 1,600,000
    expect(resultStep1.kpiBonus).toBe(1600000);
    expect(resultStep1.grossPay).toBe(13080000);
    // Insurance: 8% = 400000, 1.5% = 75000, 1% = 50000 => 525000
    expect(resultStep1.bhxh).toBe(400000);
    expect(resultStep1.bhyt).toBe(75000);
    expect(resultStep1.bhtn).toBe(50000);
    expect(resultStep1.totalInsurance).toBe(525000);
    expect(resultStep1.totalDeductions).toBe(1525000);
    expect(resultStep1.netPay).toBe(11555000);
    expect(resultStep1.explanations.length).toBeGreaterThan(0);

    // Rounding 1 vs 1000 with fractional base salary
    const oddEmployee = makeBaseEmployee({ baseSalary: 10000400, allowances: [], kpiBaseAmount: 0 });
    const partialAttendance = summarizeOfficeAttendance(
      makeOfficeRows(oddEmployee.id, Array<OfficeAttendanceCode>(25).fill('X')),
    );
    const res1 = calculateOfficePayroll({
      employee: oddEmployee,
      month: '2026-12',
      standardDays: 26,
      attendance: partialAttendance,
      input: {
        employeeId: oddEmployee.id,
        month: '2026-12',
        kpiPercent: 0,
        kpiManualAmount: null,
        otherBonus: 0,
        personalIncomeTax: 0,
        otherDeduction: 0,
        note: '',
      },
      totalAdvance: 0,
      settings: { ...DEFAULT_APP_SETTINGS, roundingStep: 1 },
    });
    const res1000 = calculateOfficePayroll({
      employee: oddEmployee,
      month: '2026-12',
      standardDays: 26,
      attendance: partialAttendance,
      input: {
        employeeId: oddEmployee.id,
        month: '2026-12',
        kpiPercent: 0,
        kpiManualAmount: null,
        otherBonus: 0,
        personalIncomeTax: 0,
        otherDeduction: 0,
        note: '',
      },
      totalAdvance: 0,
      settings: { ...DEFAULT_APP_SETTINGS, roundingStep: 1000 },
    });
    expect(res1.basePay).toBe(Math.round((10000400 * 25) / 26));
    expect(res1000.basePay).toBe(roundMoney((10000400 * 25) / 26, 1000));
    expect(res1000.basePay % 1000).toBe(0);
    expect(res1000.netPay % 1000).toBe(0);
  });

  it('test_office_rate_ratio_cap_enabled_vs_disabled', () => {
    const employee = makeBaseEmployee({ baseSalary: 13000000, allowances: [], insuranceEnabled: false, kpiBaseAmount: 0 });
    const attendance = summarizeOfficeAttendance(
      makeOfficeRows(employee.id, Array<OfficeAttendanceCode>(28).fill('X')),
    );

    const capped = calculateOfficePayroll({
      employee,
      month: '2026-12',
      standardDays: 26,
      attendance,
      input: {
        employeeId: employee.id,
        month: '2026-12',
        kpiPercent: 0,
        kpiManualAmount: null,
        otherBonus: 0,
        personalIncomeTax: 0,
        otherDeduction: 0,
        note: '',
      },
      totalAdvance: 0,
      settings: { ...DEFAULT_APP_SETTINGS, capOfficeRateRatio: true },
    });
    expect(capped.rateRatio).toBe(1);
    expect(capped.basePay).toBe(13000000);

    const uncapped = calculateOfficePayroll({
      employee,
      month: '2026-12',
      standardDays: 26,
      attendance,
      input: {
        employeeId: employee.id,
        month: '2026-12',
        kpiPercent: 0,
        kpiManualAmount: null,
        otherBonus: 0,
        personalIncomeTax: 0,
        otherDeduction: 0,
        note: '',
      },
      totalAdvance: 0,
      settings: { ...DEFAULT_APP_SETTINGS, capOfficeRateRatio: false },
    });
    expect(uncapped.rateRatio).toBeCloseTo(28 / 26, 6);
    expect(uncapped.basePay).toBe(14000000);
  });

  it('test_office_half_leave_and_late_fine', () => {
    const employee = makeBaseEmployee({ baseSalary: 10000000, allowances: [], insuranceEnabled: false, kpiBaseAmount: 0 });
    const codes: OfficeAttendanceCode[] = ['P/2', 'M', 'M', 'M', 'X', 'N'];
    const attendance = summarizeOfficeAttendance(makeOfficeRows(employee.id, codes));

    expect(attendance.workDays).toBe(5); // 0.5 + 1 + 1 + 1 + 1 + 0.5
    expect(attendance.leaveDays).toBe(0.5);
    expect(attendance.paidDays).toBe(5.5);
    expect(attendance.lateCount).toBe(3);

    const result = calculateOfficePayroll({
      employee,
      month: '2026-12',
      standardDays: 26,
      attendance,
      input: {
        employeeId: employee.id,
        month: '2026-12',
        kpiPercent: 0,
        kpiManualAmount: null,
        otherBonus: 0,
        personalIncomeTax: 0,
        otherDeduction: 0,
        note: '',
      },
      totalAdvance: 0,
      settings: { ...DEFAULT_APP_SETTINGS, lateGraceCount: 1, lateFinePerTime: 50000 },
    });

    expect(result.lateFine).toBe(100000);
    expect(result.totalDeductions).toBe(100000);
  });

  it('test_office_without_insurance_and_manual_kpi', () => {
    const employee = makeBaseEmployee({
      insuranceEnabled: false,
      kpiMode: 'percent',
      kpiBaseAmount: 2000000,
      allowances: [],
    });
    const attendance = summarizeOfficeAttendance(
      makeOfficeRows(employee.id, Array<OfficeAttendanceCode>(26).fill('X')),
    );

    const result = calculateOfficePayroll({
      employee,
      month: '2026-12',
      standardDays: 26,
      attendance,
      input: {
        employeeId: employee.id,
        month: '2026-12',
        kpiPercent: 100,
        kpiManualAmount: 1350000,
        otherBonus: 200000,
        personalIncomeTax: 150000,
        otherDeduction: 0,
        note: '',
      },
      totalAdvance: 0,
      settings: DEFAULT_APP_SETTINGS,
    });

    expect(result.totalInsurance).toBe(0);
    expect(result.bhxh).toBe(0);
    expect(result.bhyt).toBe(0);
    expect(result.bhtn).toBe(0);
    expect(result.kpiBonus).toBe(1350000);
    expect(result.grossPay).toBe(11550000);
    expect(result.netPay).toBe(11400000);
  });

  it('test_outsourced_shift_mode_fixed_night_and_attendance_bonus', () => {
    const rates = makeBaseProjectRates({
      calcMode: 'shift',
      hoursPerShift: 8,
      workerDayRate: 240000,
      nightMode: 'fixed_rate',
      workerNightRate: 300000,
      nightExtraAllowance: 20000,
      otRateNormal: 1.5,
      otRateWeekend: 2.0,
      otRateHoliday: 3.0,
      allowances: [
        { id: 'cc', name: 'Chuyên cần', type: 'attendance_bonus', amount: 500000, minDays: 24 },
      ],
    });

    // 23 shifts -> bonus = 0
    const belowThreshold = calculateOutsourcedPayroll({
      workerId: 1,
      projectId: 10,
      month: '2026-12',
      rates,
      dayQty: 18,
      nightQty: 5,
      otNormal: 4,
      otWeekend: 2,
      otHoliday: 1,
      otherBonus: 0,
      otherDeduction: 0,
      totalAdvance: 500000,
      roundingStep: 1,
    });
    expect(belowThreshold.workDaysCount).toBe(23);
    expect(belowThreshold.dayPay).toBe(18 * 240000);
    expect(belowThreshold.nightPay).toBe(5 * 300000);
    expect(belowThreshold.nightExtraPay).toBe(5 * 20000);
    // OT base hour rate = 240000 / 8 = 30000
    expect(belowThreshold.otBaseHourRate).toBe(30000);
    expect(belowThreshold.ot1Pay).toBe(4 * 30000 * 1.5);
    expect(belowThreshold.ot2Pay).toBe(2 * 30000 * 2.0);
    expect(belowThreshold.ot3Pay).toBe(1 * 30000 * 3.0);
    expect(belowThreshold.totalOtPay).toBe(180000 + 120000 + 90000);
    expect(belowThreshold.totalAllowances).toBe(0);
    expect(belowThreshold.grossPay).toBe(4320000 + 1500000 + 100000 + 390000);
    expect(belowThreshold.netPay).toBe(6310000 - 500000);
    expect(belowThreshold.explanations.length).toBeGreaterThan(0);

    // 24 shifts -> bonus = 500,000
    const atThreshold = calculateOutsourcedPayroll({
      workerId: 1,
      projectId: 10,
      month: '2026-12',
      rates,
      dayQty: 19,
      nightQty: 5,
      otNormal: 0,
      otWeekend: 0,
      otHoliday: 0,
      otherBonus: 0,
      otherDeduction: 0,
      totalAdvance: 0,
      roundingStep: 1,
    });
    expect(atThreshold.workDaysCount).toBe(24);
    expect(atThreshold.totalAllowances).toBe(500000);
    expect(atThreshold.allowanceItems[0].qualified).toBe(true);
  });

  it('test_outsourced_hourly_mode_percent_markup_and_worker_override', () => {
    const baseRates = makeBaseProjectRates({
      calcMode: 'hourly',
      hoursPerShift: 8,
      workerDayRate: 30000,
      nightMode: 'percent_markup',
      nightMarkupPercent: 30,
      nightExtraAllowance: 15000,
      allowances: [
        { id: 'meal', name: 'Hỗ trợ ăn ca', type: 'per_work_day', amount: 25000 },
        { id: 'att', name: 'Chuyên cần', type: 'attendance_bonus', amount: 300000, minDays: 22 },
      ],
    });
    const effective = resolveEffectiveProjectRates(baseRates, { workerDayRate: 35000 });
    expect(effective.workerDayRate).toBe(35000);
    expect(effective.nightMarkupPercent).toBe(30);

    const result = calculateOutsourcedPayroll({
      workerId: 2,
      projectId: 10,
      month: '2026-12',
      rates: effective,
      dayQty: 160,
      nightQty: 24,
      nightShiftCount: 3,
      workDaysCount: 23,
      otNormal: 10,
      otWeekend: 0,
      otHoliday: 0,
      otherBonus: 0,
      otherDeduction: 0,
      totalAdvance: 0,
      roundingStep: 1,
    });

    // Night unit rate = 35000 * 1.3 = 45500
    expect(result.nightUnitRate).toBe(45500);
    expect(result.dayPay).toBe(160 * 35000);
    expect(result.nightPay).toBe(24 * 45500);
    expect(result.nightExtraPay).toBe(3 * 15000);
    expect(result.ot1Pay).toBe(10 * 35000 * 1.5);
    // Allowances: 25000 * 23 = 575000 + 300000 = 875000
    expect(result.totalAllowances).toBe(875000);
    expect(result.grossPay).toBe(5600000 + 1092000 + 45000 + 525000 + 875000);
  });

  it('test_project_cost_summary_with_and_without_partner_rates', () => {
    const ratesNoPartner = makeBaseProjectRates({ partnerDayRate: null });
    const summaryNoPartner = calculateProjectCostSummary({
      projectId: 10,
      month: '2026-12',
      rates: ratesNoPartner,
      workerRows: [
        {
          grossPay: 6000000,
          totalAllowances: 500000,
          otherBonus: 0,
          totalAdvance: 1000000,
          netPay: 5000000,
          dayQty: 20,
          nightQty: 5,
          otNormal: 10,
          otWeekend: 0,
          otHoliday: 0,
        },
      ],
      extraCosts: [{ amount: 500000 }],
      roundingStep: 1,
    });
    expect(summaryNoPartner.hasPartnerRates).toBe(false);
    expect(summaryNoPartner.revenue).toBe(0);
    expect(summaryNoPartner.totalProjectCost).toBe(6500000);
    expect(summaryNoPartner.profit).toBe(0);
    expect(summaryNoPartner.marginPercent).toBe(0);

    const ratesWithPartner = makeBaseProjectRates({
      calcMode: 'shift',
      hoursPerShift: 8,
      nightMarkupPercent: 30,
      otRateNormal: 1.5,
      otRateWeekend: 2.0,
      otRateHoliday: 3.0,
      partnerDayRate: 320000,
      partnerNightRate: null, // falls back to 320000 * 1.3 = 416000
      partnerOtRateNormal: null, // falls back to 1.5
      partnerOtRateWeekend: null,
      partnerOtRateHoliday: null,
    });
    const summaryWithPartner = calculateProjectCostSummary({
      projectId: 10,
      month: '2026-12',
      rates: ratesWithPartner,
      workerRows: [
        {
          grossPay: 6000000,
          totalAllowances: 500000,
          otherBonus: 0,
          totalAdvance: 1000000,
          netPay: 5000000,
          dayQty: 20,
          nightQty: 5,
          otNormal: 8,
          otWeekend: 0,
          otHoliday: 0,
        },
      ],
      extraCosts: [{ amount: 500000 }],
      roundingStep: 1,
    });
    // Day: 20 * 320000 = 6,400,000
    // Night: 5 * 416000 = 2,080,000
    // OT1: 8 * (320000/8) * 1.5 = 480,000
    // Total revenue = 8,960,000
    expect(summaryWithPartner.hasPartnerRates).toBe(true);
    expect(summaryWithPartner.revenue).toBe(8960000);
    expect(summaryWithPartner.totalProjectCost).toBe(6500000);
    expect(summaryWithPartner.profit).toBe(2460000);
    expect(summaryWithPartner.marginPercent).toBeCloseTo((2460000 / 8960000) * 100, 5);
  });
});
