import type {
  AppSettings,
  FormulaLine,
  OfficeAllowanceCalcItem,
  OfficeAttendanceCode,
  OfficeAttendanceRow,
  OfficeAttendanceSummary,
  OfficeEmployee,
  OfficePayrollInput,
  OfficePayrollResult,
  OutsourcedAllowanceCalcItem,
  OutsourcedPayrollResult,
  ProjectCostSummary,
  ProjectRateConfig,
  RoundingStep,
} from './types';

function formatNumberVi(value: number, maxDecimals = 2): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Number(value.toFixed(maxDecimals));
  const [intPart, decPart] = String(rounded).split('.');
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return decPart ? `${formattedInt},${decPart}` : formattedInt;
}

function formatMoneyVi(value: number): string {
  const rounded = Math.round(value);
  const abs = Math.abs(rounded);
  const formatted = String(abs).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${rounded < 0 ? '-' : ''}${formatted} ₫`;
}

export function roundMoney(value: number, step: RoundingStep = 1): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = step === 1000 ? Math.round(value / 1000) * 1000 : Math.round(value);
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function summarizeOfficeAttendance(rows: OfficeAttendanceRow[]): OfficeAttendanceSummary {
  const countsByCode: Record<Exclude<OfficeAttendanceCode, null>, number> = {
    X: 0,
    N: 0,
    P: 0,
    'P/2': 0,
    L: 0,
    CD: 0,
    KL: 0,
    M: 0,
  };

  let workDays = 0;
  let leaveDays = 0;
  let holidayDays = 0;
  let unpaidDays = 0;
  let lateCount = 0;
  let otNormal = 0;
  let otWeekend = 0;
  let otHoliday = 0;

  for (const row of rows) {
    otNormal += Number(row.otNormal) || 0;
    otWeekend += Number(row.otWeekend) || 0;
    otHoliday += Number(row.otHoliday) || 0;

    if (!row.code) continue;
    countsByCode[row.code] = (countsByCode[row.code] ?? 0) + 1;

    switch (row.code) {
      case 'X':
        workDays += 1;
        break;
      case 'N':
        workDays += 0.5;
        break;
      case 'P':
        leaveDays += 1;
        break;
      case 'P/2':
        workDays += 0.5;
        leaveDays += 0.5;
        break;
      case 'L':
      case 'CD':
        holidayDays += 1;
        break;
      case 'KL':
        unpaidDays += 1;
        break;
      case 'M':
        workDays += 1;
        lateCount += 1;
        break;
    }
  }

  return {
    workDays,
    leaveDays,
    holidayDays,
    unpaidDays,
    lateCount,
    paidDays: workDays + leaveDays + holidayDays,
    otNormal,
    otWeekend,
    otHoliday,
    countsByCode,
  };
}

export interface OfficePayrollCalcParams {
  employee: OfficeEmployee;
  month: string;
  standardDays: number;
  attendance: OfficeAttendanceSummary;
  input: OfficePayrollInput;
  totalAdvance: number;
  settings: Pick<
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
}

export function calculateOfficePayroll(params: OfficePayrollCalcParams): OfficePayrollResult {
  const { employee, month, standardDays, attendance, input, totalAdvance, settings } = params;
  const step = settings.roundingStep;
  const explanations: FormulaLine[] = [];

  const safeStd = standardDays > 0 ? standardDays : 0;
  const rawRateRatio = safeStd > 0 ? attendance.paidDays / safeStd : 0;
  const rawWorkRatio = safeStd > 0 ? attendance.workDays / safeStd : 0;

  const rateRatio = settings.capOfficeRateRatio ? Math.min(1, rawRateRatio) : rawRateRatio;
  const workRatio = settings.capOfficeRateRatio ? Math.min(1, rawWorkRatio) : rawWorkRatio;

  const hoursPerDay = settings.hoursPerDayOffice > 0 ? settings.hoursPerDayOffice : 8;
  const hourlyRate = safeStd > 0 ? employee.baseSalary / (safeStd * hoursPerDay) : 0;

  const basePay = roundMoney(employee.baseSalary * rateRatio, step);
  explanations.push({
    label: 'Lương theo công',
    formula: `${formatMoneyVi(employee.baseSalary)} × (${formatNumberVi(attendance.paidDays)} / ${formatNumberVi(safeStd)}${settings.capOfficeRateRatio && rawRateRatio > 1 ? ', trần 1,0' : ''})`,
    amount: basePay,
    category: 'income',
  });

  const allowanceItems: OfficeAllowanceCalcItem[] = [];
  let totalAllowances = 0;

  for (const allowance of employee.allowances) {
    let amount = 0;
    let formula = '';
    if (allowance.calcBasis === 'work_days') {
      amount = roundMoney(allowance.amount * workRatio, step);
      formula = `${formatMoneyVi(allowance.amount)} × (${formatNumberVi(attendance.workDays)} / ${formatNumberVi(safeStd)}${settings.capOfficeRateRatio && rawWorkRatio > 1 ? ', trần 1,0' : ''})`;
    } else if (allowance.calcBasis === 'paid_days') {
      amount = roundMoney(allowance.amount * rateRatio, step);
      formula = `${formatMoneyVi(allowance.amount)} × (${formatNumberVi(attendance.paidDays)} / ${formatNumberVi(safeStd)}${settings.capOfficeRateRatio && rawRateRatio > 1 ? ', trần 1,0' : ''})`;
    } else {
      amount = allowance.amount;
      formula = `Cố định tháng`;
    }

    allowanceItems.push({
      name: allowance.name,
      baseAmount: allowance.amount,
      calcBasis: allowance.calcBasis,
      amount,
    });
    totalAllowances += amount;
    explanations.push({
      label: `Phụ cấp: ${allowance.name}`,
      formula,
      amount,
      category: 'income',
    });
  }

  const otWeightedHours =
    attendance.otNormal * settings.officeOtRateNormal +
    attendance.otWeekend * settings.officeOtRateWeekend +
    attendance.otHoliday * settings.officeOtRateHoliday;
  const otPay = roundMoney(hourlyRate * otWeightedHours, step);
  if (otPay > 0 || otWeightedHours > 0) {
    explanations.push({
      label: 'Lương tăng ca (OT)',
      formula: `${formatMoneyVi(hourlyRate)}/giờ × (${formatNumberVi(attendance.otNormal)}×${settings.officeOtRateNormal} + ${formatNumberVi(attendance.otWeekend)}×${settings.officeOtRateWeekend} + ${formatNumberVi(attendance.otHoliday)}×${settings.officeOtRateHoliday})`,
      amount: otPay,
      category: 'income',
    });
  }

  let kpiBonus = 0;
  let kpiFormula = '';
  if (input.kpiManualAmount !== null && input.kpiManualAmount !== undefined) {
    kpiBonus = input.kpiManualAmount;
    kpiFormula = 'Nhập trực tiếp';
  } else if (employee.kpiMode === 'manual') {
    kpiBonus = 0;
    kpiFormula = 'Chế độ nhập trực tiếp (0)';
  } else {
    const pct = Number(input.kpiPercent) || 0;
    kpiBonus = roundMoney(employee.kpiBaseAmount * (pct / 100), step);
    kpiFormula = `${formatMoneyVi(employee.kpiBaseAmount)} × ${formatNumberVi(pct)}%`;
  }
  if (kpiBonus > 0 || employee.kpiBaseAmount > 0) {
    explanations.push({
      label: 'Thưởng KPI',
      formula: kpiFormula,
      amount: kpiBonus,
      category: 'income',
    });
  }

  const otherBonus = Number(input.otherBonus) || 0;
  if (otherBonus !== 0) {
    explanations.push({
      label: 'Thưởng khác / Hoa hồng',
      formula: 'Nhập tay trong kỳ',
      amount: otherBonus,
      category: 'income',
    });
  }

  const grossPay = basePay + totalAllowances + otPay + kpiBonus + otherBonus;

  let bhxh = 0;
  let bhyt = 0;
  let bhtn = 0;
  if (employee.insuranceEnabled) {
    bhxh = roundMoney((employee.insuranceSalary * employee.bhxhRate) / 100, step);
    bhyt = roundMoney((employee.insuranceSalary * employee.bhytRate) / 100, step);
    bhtn = roundMoney((employee.insuranceSalary * employee.bhtnRate) / 100, step);
    explanations.push({
      label: `BHXH (${formatNumberVi(employee.bhxhRate)}%)`,
      formula: `${formatMoneyVi(employee.insuranceSalary)} × ${formatNumberVi(employee.bhxhRate)}%`,
      amount: bhxh,
      category: 'deduction',
    });
    explanations.push({
      label: `BHYT (${formatNumberVi(employee.bhytRate)}%)`,
      formula: `${formatMoneyVi(employee.insuranceSalary)} × ${formatNumberVi(employee.bhytRate)}%`,
      amount: bhyt,
      category: 'deduction',
    });
    explanations.push({
      label: `BHTN (${formatNumberVi(employee.bhtnRate)}%)`,
      formula: `${formatMoneyVi(employee.insuranceSalary)} × ${formatNumberVi(employee.bhtnRate)}%`,
      amount: bhtn,
      category: 'deduction',
    });
  }
  const totalInsurance = bhxh + bhyt + bhtn;

  const personalIncomeTax = Number(input.personalIncomeTax) || 0;
  if (personalIncomeTax > 0) {
    explanations.push({
      label: 'Thuế TNCN',
      formula: 'Nhập tay trong kỳ',
      amount: personalIncomeTax,
      category: 'deduction',
    });
  }

  const fixedDeduction = Number(employee.fixedDeduction) || 0;
  if (fixedDeduction > 0) {
    explanations.push({
      label: 'Khấu trừ cố định',
      formula: 'Theo hồ sơ nhân viên',
      amount: fixedDeduction,
      category: 'deduction',
    });
  }

  const chargeableLateCount = Math.max(0, attendance.lateCount - settings.lateGraceCount);
  const lateFine =
    settings.lateFinePerTime > 0 ? chargeableLateCount * settings.lateFinePerTime : 0;
  if (lateFine > 0) {
    explanations.push({
      label: 'Phạt đi muộn/về sớm',
      formula: `(${attendance.lateCount} - ${settings.lateGraceCount}) lần × ${formatMoneyVi(settings.lateFinePerTime)}`,
      amount: lateFine,
      category: 'deduction',
    });
  }

  const otherDeduction = Number(input.otherDeduction) || 0;
  if (otherDeduction > 0) {
    explanations.push({
      label: 'Khấu trừ / Phạt khác',
      formula: input.note ? `Ghi chú: ${input.note}` : 'Nhập tay trong kỳ',
      amount: otherDeduction,
      category: 'deduction',
    });
  }

  const advance = Number(totalAdvance) || 0;
  if (advance > 0) {
    explanations.push({
      label: 'Tạm ứng đã chi trong kỳ',
      formula: `Tổng phiếu tạm ứng đã chi tháng ${month}`,
      amount: advance,
      category: 'deduction',
    });
  }

  const totalDeductions =
    totalInsurance + personalIncomeTax + fixedDeduction + lateFine + otherDeduction + advance;
  const netPay = roundMoney(grossPay - totalDeductions, step);

  return {
    employeeId: employee.id,
    month,
    standardDays: safeStd,
    workDays: attendance.workDays,
    leaveDays: attendance.leaveDays,
    holidayDays: attendance.holidayDays,
    unpaidDays: attendance.unpaidDays,
    paidDays: attendance.paidDays,
    lateCount: attendance.lateCount,
    otNormal: attendance.otNormal,
    otWeekend: attendance.otWeekend,
    otHoliday: attendance.otHoliday,
    rateRatio,
    workRatio,
    hourlyRate,
    basePay,
    allowanceItems,
    totalAllowances,
    otPay,
    kpiBonus,
    otherBonus,
    grossPay,
    bhxh,
    bhyt,
    bhtn,
    totalInsurance,
    personalIncomeTax,
    fixedDeduction,
    lateFine,
    otherDeduction,
    totalAdvance: advance,
    totalDeductions,
    netPay,
    explanations,
  };
}

export function resolveEffectiveProjectRates(
  base: ProjectRateConfig,
  override?: Partial<ProjectRateConfig> | null,
): ProjectRateConfig {
  if (!override) {
    return {
      ...base,
      allowances: base.allowances.map((a) => ({ ...a })),
    };
  }

  const resolved: ProjectRateConfig = {
    ...base,
    allowances: base.allowances.map((a) => ({ ...a })),
  };

  const keys = Object.keys(override) as Array<keyof ProjectRateConfig>;
  for (const key of keys) {
    const val = override[key];
    if (val === undefined || val === null) continue;
    if (key === 'allowances' && Array.isArray(val)) {
      resolved.allowances = val.map((a) => ({ ...a }));
    } else {
      (resolved as unknown as Record<string, unknown>)[key] = val;
    }
  }

  return resolved;
}

export interface OutsourcedPayrollCalcParams {
  workerId: number;
  projectId: number;
  month: string;
  rates: ProjectRateConfig;
  dayQty: number;
  nightQty: number;
  nightShiftCount?: number | null;
  workDaysCount?: number | null;
  otNormal: number;
  otWeekend: number;
  otHoliday: number;
  otherBonus: number;
  otherDeduction: number;
  totalAdvance: number;
  roundingStep: RoundingStep;
  note?: string;
}

export function calculateOutsourcedPayroll(
  params: OutsourcedPayrollCalcParams,
): OutsourcedPayrollResult {
  const {
    workerId,
    projectId,
    month,
    rates,
    dayQty,
    nightQty,
    otNormal,
    otWeekend,
    otHoliday,
    otherBonus,
    otherDeduction,
    totalAdvance,
    roundingStep: step,
    note,
  } = params;

  const explanations: FormulaLine[] = [];
  const unitLabel = rates.calcMode === 'shift' ? 'ca' : 'giờ';

  const dayUnitRate = rates.workerDayRate;
  const otBaseHourRate =
    rates.calcMode === 'shift'
      ? rates.hoursPerShift > 0
        ? rates.workerDayRate / rates.hoursPerShift
        : 0
      : rates.workerDayRate;

  const nightUnitRate =
    rates.nightMode === 'fixed_rate'
      ? rates.workerNightRate
      : dayUnitRate * (1 + rates.nightMarkupPercent / 100);

  const effectiveWorkDays =
    params.workDaysCount !== null && params.workDaysCount !== undefined
      ? params.workDaysCount
      : rates.calcMode === 'shift'
        ? dayQty + nightQty
        : 0;

  const effectiveNightShifts =
    params.nightShiftCount !== null && params.nightShiftCount !== undefined
      ? params.nightShiftCount
      : rates.calcMode === 'shift'
        ? nightQty
        : 0;

  const dayPay = roundMoney(dayQty * dayUnitRate, step);
  explanations.push({
    label: `Tiền công ngày (${unitLabel})`,
    formula: `${formatNumberVi(dayQty)} ${unitLabel} × ${formatMoneyVi(dayUnitRate)}`,
    amount: dayPay,
    category: 'income',
  });

  const nightPay = roundMoney(nightQty * nightUnitRate, step);
  if (nightQty > 0 || nightPay > 0) {
    const nightRateFormula =
      rates.nightMode === 'fixed_rate'
        ? formatMoneyVi(nightUnitRate)
        : `${formatMoneyVi(dayUnitRate)} × (1 + ${formatNumberVi(rates.nightMarkupPercent)}%) = ${formatMoneyVi(nightUnitRate)}`;
    explanations.push({
      label: `Tiền công đêm (${unitLabel})`,
      formula: `${formatNumberVi(nightQty)} ${unitLabel} × ${nightRateFormula}`,
      amount: nightPay,
      category: 'income',
    });
  }

  const nightExtraPay = roundMoney(effectiveNightShifts * rates.nightExtraAllowance, step);
  if (nightExtraPay > 0) {
    explanations.push({
      label: 'Phụ cấp ca đêm cố định',
      formula: `${formatNumberVi(effectiveNightShifts)} ca đêm × ${formatMoneyVi(rates.nightExtraAllowance)}`,
      amount: nightExtraPay,
      category: 'income',
    });
  }

  const ot1Pay = roundMoney(otNormal * otBaseHourRate * rates.otRateNormal, step);
  const ot2Pay = roundMoney(otWeekend * otBaseHourRate * rates.otRateWeekend, step);
  const ot3Pay = roundMoney(otHoliday * otBaseHourRate * rates.otRateHoliday, step);
  const totalOtPay = ot1Pay + ot2Pay + ot3Pay;

  if (otNormal > 0) {
    explanations.push({
      label: `OT thường (×${formatNumberVi(rates.otRateNormal)})`,
      formula: `${formatNumberVi(otNormal)} giờ × ${formatMoneyVi(otBaseHourRate)} × ${formatNumberVi(rates.otRateNormal)}`,
      amount: ot1Pay,
      category: 'income',
    });
  }
  if (otWeekend > 0) {
    explanations.push({
      label: `OT đêm / CN (×${formatNumberVi(rates.otRateWeekend)})`,
      formula: `${formatNumberVi(otWeekend)} giờ × ${formatMoneyVi(otBaseHourRate)} × ${formatNumberVi(rates.otRateWeekend)}`,
      amount: ot2Pay,
      category: 'income',
    });
  }
  if (otHoliday > 0) {
    explanations.push({
      label: `OT Lễ / Tết (×${formatNumberVi(rates.otRateHoliday)})`,
      formula: `${formatNumberVi(otHoliday)} giờ × ${formatMoneyVi(otBaseHourRate)} × ${formatNumberVi(rates.otRateHoliday)}`,
      amount: ot3Pay,
      category: 'income',
    });
  }

  const allowanceItems: OutsourcedAllowanceCalcItem[] = [];
  let totalAllowances = 0;

  for (const allowance of rates.allowances) {
    let amount = 0;
    let qualified = true;
    let formula = '';

    if (allowance.type === 'per_work_day') {
      amount = roundMoney(allowance.amount * effectiveWorkDays, step);
      formula = `${formatMoneyVi(allowance.amount)} × ${formatNumberVi(effectiveWorkDays)} ngày công`;
    } else if (allowance.type === 'fixed_monthly') {
      amount = allowance.amount;
      formula = 'Cố định tháng';
    } else {
      const minDays = allowance.minDays ?? 0;
      qualified = effectiveWorkDays >= minDays;
      amount = qualified ? allowance.amount : 0;
      formula = qualified
        ? `Đạt ngưỡng (${formatNumberVi(effectiveWorkDays)} ≥ ${formatNumberVi(minDays)} ngày)`
        : `Chưa đạt ngưỡng (${formatNumberVi(effectiveWorkDays)} < ${formatNumberVi(minDays)} ngày)`;
    }

    allowanceItems.push({
      id: allowance.id,
      name: allowance.name,
      type: allowance.type,
      baseAmount: allowance.amount,
      minDays: allowance.minDays,
      qualified,
      amount,
    });
    totalAllowances += amount;

    explanations.push({
      label: `Phụ cấp: ${allowance.name}`,
      formula,
      amount,
      category: 'income',
    });
  }

  const bonus = Number(otherBonus) || 0;
  if (bonus !== 0) {
    explanations.push({
      label: 'Thưởng khác',
      formula: 'Nhập tay trong kỳ',
      amount: bonus,
      category: 'income',
    });
  }

  const grossPay = dayPay + nightPay + nightExtraPay + totalOtPay + totalAllowances + bonus;

  const defaultDeduction = Number(rates.defaultDeduction) || 0;
  if (defaultDeduction > 0) {
    explanations.push({
      label: 'Khấu trừ mặc định dự án',
      formula: 'Theo cấu hình dự án',
      amount: defaultDeduction,
      category: 'deduction',
    });
  }

  const deduction = Number(otherDeduction) || 0;
  if (deduction > 0) {
    explanations.push({
      label: 'Khấu trừ / Phạt khác',
      formula: note ? `Ghi chú: ${note}` : 'Nhập tay trong kỳ',
      amount: deduction,
      category: 'deduction',
    });
  }

  const advance = Number(totalAdvance) || 0;
  if (advance > 0) {
    explanations.push({
      label: 'Tạm ứng đã chi trong kỳ (theo dự án)',
      formula: `Tổng phiếu tạm ứng đã chi tháng ${month}`,
      amount: advance,
      category: 'deduction',
    });
  }

  const totalDeductions = defaultDeduction + deduction + advance;
  const netPay = roundMoney(grossPay - totalDeductions, step);

  return {
    workerId,
    projectId,
    month,
    calcMode: rates.calcMode,
    dayQty,
    nightQty,
    nightShiftCount: effectiveNightShifts,
    workDaysCount: effectiveWorkDays,
    otNormal,
    otWeekend,
    otHoliday,
    dayUnitRate,
    nightUnitRate,
    otBaseHourRate,
    dayPay,
    nightPay,
    nightExtraPay,
    ot1Pay,
    ot2Pay,
    ot3Pay,
    totalOtPay,
    allowanceItems,
    totalAllowances,
    otherBonus: bonus,
    grossPay,
    defaultDeduction,
    otherDeduction: deduction,
    totalAdvance: advance,
    totalDeductions,
    netPay,
    explanations,
  };
}

export interface ProjectCostSummaryParams {
  projectId: number;
  month: string;
  rates: ProjectRateConfig;
  workerRows: Array<{
    grossPay: number;
    totalAllowances: number;
    otherBonus: number;
    totalAdvance: number;
    netPay: number;
    dayQty: number;
    nightQty: number;
    otNormal: number;
    otWeekend: number;
    otHoliday: number;
  }>;
  extraCosts: Array<{ amount: number }>;
  roundingStep: RoundingStep;
}

export function calculateProjectCostSummary(params: ProjectCostSummaryParams): ProjectCostSummary {
  const { projectId, month, rates, workerRows, extraCosts, roundingStep } = params;

  let totalDayQty = 0;
  let totalNightQty = 0;
  let totalOtNormal = 0;
  let totalOtWeekend = 0;
  let totalOtHoliday = 0;
  let totalWorkerGross = 0;
  let totalAllowances = 0;
  let totalOtherBonus = 0;
  let totalAdvance = 0;
  let totalNetPay = 0;

  for (const row of workerRows) {
    totalDayQty += row.dayQty;
    totalNightQty += row.nightQty;
    totalOtNormal += row.otNormal;
    totalOtWeekend += row.otWeekend;
    totalOtHoliday += row.otHoliday;
    totalWorkerGross += row.grossPay;
    totalAllowances += row.totalAllowances;
    totalOtherBonus += row.otherBonus;
    totalAdvance += row.totalAdvance;
    totalNetPay += row.netPay;
  }

  const totalExtraCosts = extraCosts.reduce((sum, cost) => sum + (Number(cost.amount) || 0), 0);
  const totalProjectCost = totalWorkerGross + totalExtraCosts;

  const hasPartnerRates = rates.partnerDayRate !== null && rates.partnerDayRate > 0;
  let revenue = 0;
  let profit = 0;
  let marginPercent = 0;

  if (hasPartnerRates) {
    const partnerDayRate = rates.partnerDayRate as number;
    const partnerNightRateEff =
      rates.partnerNightRate !== null && rates.partnerNightRate !== undefined
        ? rates.partnerNightRate
        : partnerDayRate * (1 + rates.nightMarkupPercent / 100);
    const partnerOtBase =
      rates.calcMode === 'shift'
        ? rates.hoursPerShift > 0
          ? partnerDayRate / rates.hoursPerShift
          : 0
        : partnerDayRate;
    const ot1 = rates.partnerOtRateNormal ?? rates.otRateNormal;
    const ot2 = rates.partnerOtRateWeekend ?? rates.otRateWeekend;
    const ot3 = rates.partnerOtRateHoliday ?? rates.otRateHoliday;

    revenue = roundMoney(
      totalDayQty * partnerDayRate +
        totalNightQty * partnerNightRateEff +
        totalOtNormal * partnerOtBase * ot1 +
        totalOtWeekend * partnerOtBase * ot2 +
        totalOtHoliday * partnerOtBase * ot3,
      roundingStep,
    );
    profit = revenue - totalProjectCost;
    marginPercent = revenue > 0 ? (profit / revenue) * 100 : 0;
  }

  return {
    projectId,
    month,
    workerCount: workerRows.length,
    totalDayQty,
    totalNightQty,
    totalOtHours: totalOtNormal + totalOtWeekend + totalOtHoliday,
    totalWorkerGross,
    totalAllowances,
    totalOtherBonus,
    totalAdvance,
    totalNetPay,
    totalExtraCosts,
    totalProjectCost,
    hasPartnerRates,
    revenue,
    profit,
    marginPercent,
  };
}
