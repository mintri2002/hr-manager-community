import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
} from '../../src/main/services/excel-service';
import { readSafeImageDataUrl, renderPayslipHtmlDocument } from '../../src/main/services/payslip-html';
import { buildPayslipPdfFilename, sanitizeFileNamePart } from '../../src/main/services/pdf-service';
import { numberToVietnameseWords } from '../../src/shared/number-to-vi-words';
import type {
  AnnualLeaveBalance,
  CompanyInfo,
  LeaveRequest,
  OfficeAttendanceRow,
  OfficeEmployee,
  OfficePayrollRow,
  OutsourcedPayrollRow,
  OutsourcedSummaryRow,
  OutsourcedWorker,
  PartnerReconciliationRow,
  PayslipViewData,
  Project,
  ProjectCostSummary,
  ProjectExtraCost,
  ProjectRateConfig,
  SalaryAdvance,
  WorkerProjectAssignment,
} from '../../src/shared/types';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vb-hr-excel-test-'));
}

function sampleCompany(): CompanyInfo {
  return {
    name: 'Công ty của bạn',
    address: 'Số 123 Đường Nguyễn Văn Linh, TP. Đà Nẵng',
    phone: '0236 123 4567',
    taxCode: '0401234567',
    logoPath: null,
    preparedBy: 'Nguyễn Thị Lan',
    directorName: 'Trần Văn Minh',
  };
}

function sampleOfficeEmployee(id: number, code: string, name: string): OfficeEmployee {
  return {
    id,
    employeeCode: code,
    fullName: name,
    department: 'Nhân sự',
    position: 'Chuyên viên',
    phone: '0901234567',
    citizenId: '048199001122',
    bankAccount: '1234567890',
    bankName: 'Vietcombank',
    startDate: '2025-01-01',
    endDate: null,
    status: 'active',
    baseSalary: 12_000_000,
    insuranceSalary: 10_000_000,
    insuranceEnabled: true,
    bhxhRate: 8,
    bhytRate: 1.5,
    bhtnRate: 1,
    fixedDeduction: 0,
    kpiMode: 'percent',
    kpiBaseAmount: 2_000_000,
    annualLeaveQuota: 12,
    allowances: [{ name: 'Ăn trưa', amount: 730_000, calcBasis: 'work_days' }],
    note: '',
  };
}

function sampleProject(): { project: Project; rates: ProjectRateConfig } {
  const rates: ProjectRateConfig = {
    projectId: 1,
    calcMode: 'shift',
    hoursPerShift: 8,
    workerDayRate: 320_000,
    nightMode: 'percent_markup',
    workerNightRate: 0,
    nightMarkupPercent: 30,
    nightExtraAllowance: 20_000,
    otRateNormal: 1.5,
    otRateWeekend: 2.0,
    otRateHoliday: 3.0,
    partnerDayRate: 420_000,
    partnerNightRate: null,
    partnerOtRateNormal: null,
    partnerOtRateWeekend: null,
    partnerOtRateHoliday: null,
    defaultDeduction: 0,
    allowances: [{ id: 'a1', name: 'Chuyên cần', type: 'attendance_bonus', amount: 500_000, minDays: 24 }],
  };
  const project: Project = {
    id: 1,
    code: 'NM-ABC',
    name: 'Bộ phận / Dự án ABC',
    partnerContact: 'Chị Hoa',
    defaultAttendanceMode: 'summary',
    status: 'active',
    partnerColumnMapJson: null,
    note: '',
    rateConfig: rates,
  };
  return { project, rates };
}

function samplePayslip(overrides?: Partial<PayslipViewData>): PayslipViewData {
  const netPay = overrides?.netPay ?? 12_500_000;
  return {
    scope: 'office',
    month: '2026-12',
    company: sampleCompany(),
    personCode: 'NV001',
    fullName: 'Nguyễn Văn An',
    departmentOrProject: 'Phòng Nhân sự',
    position: 'Chuyên viên',
    bankAccount: '1234567890',
    bankName: 'Vietcombank',
    attendanceLines: [
      { label: 'Công chuẩn', value: '27 ngày' },
      { label: 'Công đi làm', value: '26 ngày' },
      { label: 'Phép năm hưởng lương', value: '1 ngày' },
    ],
    incomeLines: [
      { label: 'Lương theo công', formula: '12.000.000 × 27/27', amount: 12_000_000, category: 'income' },
      { label: 'Thưởng KPI', formula: '2.000.000 × 100%', amount: 2_000_000, category: 'income' },
    ],
    deductionLines: [
      { label: 'BHXH (8%)', formula: '10.000.000 × 8%', amount: 800_000, category: 'deduction' },
      { label: 'Tạm ứng', formula: '1 phiếu đã chi', amount: 700_000, category: 'deduction' },
    ],
    grossPay: 14_000_000,
    totalDeductions: 1_500_000,
    netPay,
    netPayWords: numberToVietnameseWords(netPay),
    exportedAt: '31/12/2026',
    ...overrides,
  };
}

function collectFormulaStrings(sheet: ExcelJS.Worksheet): string[] {
  const formulas: string[] = [];
  sheet.eachRow((row) => {
    row.eachCell((cell) => {
      if (cell.value && typeof cell.value === 'object' && 'formula' in cell.value) {
        formulas.push(String((cell.value as ExcelJS.CellFormulaValue).formula));
      }
    });
  });
  return formulas;
}

describe('excel-service & payslip-html & pdf-service', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = createTempDir();
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('test_parse_partner_excel_handles_comma_decimals_whitespace_diacritics_and_duplicates', async () => {
    const filePath = path.join(tempDir, 'partner_messy.xlsx');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('BangCongDoiTac');
    ws.addRow(['BÁO CÁO CÔNG NHÀ MÁY THÁNG 12/2026']);
    ws.addRow([
      'Mã thẻ',
      'Họ và tên',
      'Công ngày',
      'Công đêm',
      'Số ca đêm',
      'Số ngày đi làm',
      'OT 150%',
      'OT 200%',
      'OT 300%',
    ]);
    ws.addRow([
      '  \u200Bthe-01\u00A0 ',
      'Nguyễn Văn Án',
      '26,5',
      ' 12,0 ',
      '',
      'N/A',
      { formula: '10+2.5', result: 12.5 },
      'không có',
      '  ',
    ]);
    ws.addRow([
      'THE-01',
      'Nguyễn Văn Án',
      '3,5',
      '',
      '2',
      '4',
      '1,5',
      '0',
      '0',
    ]);
    ws.addRow([
      '  the-02 ',
      'Trần Thị Bình',
      '20',
      '5,5',
      '5',
      '25,5',
      '8,0',
      '2,5',
      '1',
    ]);
    await wb.xlsx.writeFile(filePath);

    const inspection = await inspectExcelWorkbook(filePath);
    expect(inspection.sheets).toEqual(['BangCongDoiTac']);
    expect(inspection.previewRows.length).toBeGreaterThanOrEqual(4);

    const preview = await parsePartnerExcelRows(filePath, {
      sheetName: 'BangCongDoiTac',
      headerRow: 2,
      factoryCardCodeCol: 'A',
      fullNameCol: 'B',
      dayQtyCol: 'C',
      nightQtyCol: 'D',
      nightShiftCountCol: 'E',
      workDaysCountCol: 'F',
      otNormalCol: 'G',
      otWeekendCol: 'H',
      otHolidayCol: 'I',
    });

    expect(preview.rows).toHaveLength(3);
    const first = preview.rows[0];
    expect(first.factoryCardCode).toBe('THE-01');
    expect(first.partnerName).toBe('Nguyễn Văn Án');
    expect(first.dayQty).toBe(26.5);
    expect(first.nightQty).toBe(12);
    expect(first.nightShiftCount).toBeNull();
    expect(first.workDaysCount).toBeNull();
    expect(first.otNormal).toBe(12.5);
    expect(first.otWeekend).toBe(0);
    expect(first.otHoliday).toBe(0);

    // Zero NaN anywhere
    for (const r of preview.rows) {
      for (const val of [r.dayQty, r.nightQty, r.otNormal, r.otWeekend, r.otHoliday]) {
        expect(Number.isNaN(val)).toBe(false);
        expect(Number.isFinite(val)).toBe(true);
      }
      if (r.nightShiftCount !== null) expect(Number.isNaN(r.nightShiftCount)).toBe(false);
      if (r.workDaysCount !== null) expect(Number.isNaN(r.workDaysCount)).toBe(false);
    }

    // Duplicate detection
    expect(preview.duplicateGroups).toHaveLength(1);
    expect(preview.duplicateGroups[0].normalizedCardCode).toBe('THE-01');
    expect(preview.duplicateGroups[0].count).toBe(2);
    expect(preview.warnings.some((w) => w.includes('THE-01'))).toBe(true);
  });

  it('test_export_office_and_project_payroll_excel_contain_real_sum_formulas', async () => {
    const officeOut = path.join(tempDir, 'BangLuong_VanPhong_2026-12.xlsx');
    const emp1 = sampleOfficeEmployee(1, 'NV001', 'Nguyễn Văn An');
    const emp2 = sampleOfficeEmployee(2, 'NV002', 'Trần Thị Bình');

    const officeRows: OfficePayrollRow[] = [emp1, emp2].map((employee, idx) => ({
      employee,
      input: {
        employeeId: employee.id,
        month: '2026-12',
        kpiPercent: 100,
        kpiManualAmount: null,
        otherBonus: 500_000 * idx,
        personalIncomeTax: 0,
        otherDeduction: 0,
        note: '',
      },
      result: {
        employeeId: employee.id,
        month: '2026-12',
        standardDays: 27,
        workDays: 26,
        leaveDays: 1,
        holidayDays: 0,
        unpaidDays: 0,
        paidDays: 27,
        lateCount: 0,
        otNormal: 2,
        otWeekend: 0,
        otHoliday: 0,
        rateRatio: 1,
        workRatio: 26 / 27,
        hourlyRate: 55_556,
        basePay: 12_000_000,
        allowanceItems: [{ name: 'Ăn trưa', baseAmount: 730_000, calcBasis: 'work_days', amount: 702_963 }],
        totalAllowances: 702_963,
        otPay: 166_667,
        kpiBonus: 2_000_000,
        otherBonus: 500_000 * idx,
        grossPay: 14_869_630 + 500_000 * idx,
        bhxh: 800_000,
        bhyt: 150_000,
        bhtn: 100_000,
        totalInsurance: 1_050_000,
        personalIncomeTax: 0,
        fixedDeduction: 0,
        lateFine: 0,
        otherDeduction: 0,
        totalAdvance: 1_000_000,
        totalDeductions: 2_050_000,
        netPay: 12_819_630 + 500_000 * idx,
        explanations: [],
      },
      isFromSnapshot: false,
    }));

    await exportOfficePayrollExcel({
      month: '2026-12',
      rows: officeRows,
      standardDays: 27,
      outputPath: officeOut,
      company: sampleCompany(),
    });

    const officeWb = new ExcelJS.Workbook();
    await officeWb.xlsx.readFile(officeOut);
    const officeWs = officeWb.worksheets[0];
    expect(officeWs.name).toBe('Bang luong VP');

    // Verify #1B365D brand header fill
    let foundBrandHeader = false;
    officeWs.eachRow((row) => {
      row.eachCell((cell) => {
        const fill = cell.fill as ExcelJS.FillPattern | undefined;
        if (fill?.type === 'pattern' && fill.fgColor?.argb?.toUpperCase() === 'FF1B365D') {
          foundBrandHeader = true;
        }
      });
    });
    expect(foundBrandHeader).toBe(true);

    const officeFormulas = collectFormulaStrings(officeWs);
    expect(officeFormulas.some((f) => f.toUpperCase().startsWith('SUM('))).toBe(true);

    // Project Payroll (2 sheets: detail + cost summary)
    const { project, rates } = sampleProject();
    const projOut = path.join(tempDir, 'BangLuong_DuAn_NM-ABC_2026-12.xlsx');
    const worker: OutsourcedWorker = {
      id: 10,
      workerCode: 'CN001',
      fullName: 'Lê Văn Cường',
      phone: '0911222333',
      citizenId: '048099002233',
      bankAccount: '9988776655',
      bankName: 'ACB',
      status: 'active',
      note: '',
    };
    const assignment: WorkerProjectAssignment = {
      id: 100,
      workerId: 10,
      projectId: 1,
      factoryCardCode: 'THE-01',
      startDate: '2026-01-01',
      endDate: null,
      status: 'active',
      overrideRates: null,
    };
    const projRows: OutsourcedPayrollRow[] = [
      {
        worker,
        assignment,
        effectiveRates: rates,
        input: { workerId: 10, projectId: 1, month: '2026-12', otherBonus: 200_000, otherDeduction: 0, note: '' },
        result: {
          workerId: 10,
          projectId: 1,
          month: '2026-12',
          calcMode: 'shift',
          dayQty: 20,
          nightQty: 5,
          nightShiftCount: 5,
          workDaysCount: 25,
          otNormal: 10,
          otWeekend: 4,
          otHoliday: 0,
          dayUnitRate: 320_000,
          nightUnitRate: 416_000,
          otBaseHourRate: 40_000,
          dayPay: 6_400_000,
          nightPay: 2_080_000,
          nightExtraPay: 100_000,
          ot1Pay: 600_000,
          ot2Pay: 320_000,
          ot3Pay: 0,
          totalOtPay: 920_000,
          allowanceItems: [
            { id: 'a1', name: 'Chuyên cần', type: 'attendance_bonus', baseAmount: 500_000, minDays: 24, qualified: true, amount: 500_000 },
          ],
          totalAllowances: 500_000,
          otherBonus: 200_000,
          grossPay: 10_200_000,
          defaultDeduction: 0,
          otherDeduction: 0,
          totalAdvance: 2_000_000,
          totalDeductions: 2_000_000,
          netPay: 8_200_000,
          explanations: [],
        },
        source: 'reconciliation',
        isFromSnapshot: false,
      },
    ];
    const summary: ProjectCostSummary = {
      projectId: 1,
      month: '2026-12',
      workerCount: 1,
      totalDayQty: 20,
      totalNightQty: 5,
      totalOtHours: 14,
      totalWorkerGross: 10_200_000,
      totalAllowances: 500_000,
      totalOtherBonus: 200_000,
      totalAdvance: 2_000_000,
      totalNetPay: 8_200_000,
      totalExtraCosts: 1_500_000,
      totalProjectCost: 11_700_000,
      hasPartnerRates: true,
      revenue: 12_420_000,
      profit: 720_000,
      marginPercent: 5.8,
    };
    const extraCosts: ProjectExtraCost[] = [
      { id: 1, projectId: 1, month: '2026-12', category: 'Xe đưa đón', description: 'Chuyến xe tháng 12', amount: 1_500_000 },
    ];

    await exportProjectPayrollExcel({
      project,
      month: '2026-12',
      rows: projRows,
      summary,
      extraCosts,
      outputPath: projOut,
      company: sampleCompany(),
    });

    const projWb = new ExcelJS.Workbook();
    await projWb.xlsx.readFile(projOut);
    expect(projWb.worksheets.map((s) => s.name)).toEqual([
      'Bang luong chi tiet',
      'Tong hop chi phi DA',
    ]);
    const detailFormulas = collectFormulaStrings(projWb.worksheets[0]);
    const costFormulas = collectFormulaStrings(projWb.worksheets[1]);
    expect(detailFormulas.some((f) => f.toUpperCase().startsWith('SUM('))).toBe(true);
    expect(costFormulas.some((f) => f.toUpperCase().startsWith('SUM('))).toBe(true);
  });

  it('test_export_templates_and_reconciliation_excel', async () => {
    const tOffice = path.join(tempDir, 'Mau_BangCong_VP.xlsx');
    const tWorkers = path.join(tempDir, 'Mau_DanhSach_CongNhan.xlsx');
    const tPartner = path.join(tempDir, 'Mau_CongDoiTac.xlsx');

    await exportImportTemplate('office_attendance', tOffice);
    await exportImportTemplate('workers', tWorkers);
    await exportImportTemplate('partner_attendance', tPartner);

    for (const p of [tOffice, tWorkers, tPartner]) {
      expect(fs.existsSync(p)).toBe(true);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(p);
      expect(wb.worksheets.length).toBe(1);
    }

    // Reconciliation highlighting mismatch rows in #FFF1E8
    const { project } = sampleProject();
    const reconOut = path.join(tempDir, 'DoiChieuCong_NM-ABC_2026-12.xlsx');
    const reconRows: PartnerReconciliationRow[] = [
      {
        projectId: 1,
        month: '2026-12',
        matchKey: 'THE-01',
        workerId: 10,
        workerCode: 'CN001',
        factoryCardCode: 'THE-01',
        partnerName: 'Lê Văn Cường',
        partnerDayQty: 20,
        partnerNightQty: 5,
        partnerNightShiftCount: 5,
        partnerWorkDaysCount: 25,
        partnerOtNormal: 10,
        partnerOtWeekend: 0,
        partnerOtHoliday: 0,
        vbDayQty: 20,
        vbNightQty: 5,
        vbNightShiftCount: 5,
        vbWorkDaysCount: 25,
        vbOtNormal: 10,
        vbOtWeekend: 0,
        vbOtHoliday: 0,
        matchStatus: 'matched',
        resolution: 'use_vb',
        finalDayQty: 20,
        finalNightQty: 5,
        finalNightShiftCount: 5,
        finalWorkDaysCount: 25,
        finalOtNormal: 10,
        finalOtWeekend: 0,
        finalOtHoliday: 0,
        note: '',
      },
      {
        projectId: 1,
        month: '2026-12',
        matchKey: 'THE-02',
        workerId: 11,
        workerCode: 'CN002',
        factoryCardCode: 'THE-02',
        partnerName: 'Phạm Thị Dung',
        partnerDayQty: 18,
        partnerNightQty: 4,
        partnerNightShiftCount: 4,
        partnerWorkDaysCount: 22,
        partnerOtNormal: 6,
        partnerOtWeekend: 0,
        partnerOtHoliday: 0,
        vbDayQty: 20,
        vbNightQty: 4,
        vbNightShiftCount: 4,
        vbWorkDaysCount: 24,
        vbOtNormal: 8,
        vbOtWeekend: 0,
        vbOtHoliday: 0,
        matchStatus: 'mismatch',
        resolution: 'use_partner',
        finalDayQty: 18,
        finalNightQty: 4,
        finalNightShiftCount: 4,
        finalWorkDaysCount: 22,
        finalOtNormal: 6,
        finalOtWeekend: 0,
        finalOtHoliday: 0,
        note: 'Đối tác trừ 2 ca vắng',
      },
    ];

    await exportReconciliationExcel({
      project,
      month: '2026-12',
      rows: reconRows,
      outputPath: reconOut,
      company: sampleCompany(),
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(reconOut);
    const ws = wb.worksheets[0];

    let foundMismatchHighlight = false;
    let foundMismatchTextColor = false;
    ws.eachRow((row) => {
      if (row.getCell(2).value === 'THE-02') {
        const fill = row.getCell(2).fill as ExcelJS.FillPattern | undefined;
        if (fill?.type === 'pattern' && fill.fgColor?.argb?.toUpperCase() === 'FFFFF1E8') {
          foundMismatchHighlight = true;
        }
        if (row.getCell(2).font?.color?.argb?.toUpperCase() === 'FFC2410C') {
          foundMismatchTextColor = true;
        }
      }
    });
    expect(foundMismatchHighlight).toBe(true);
    expect(foundMismatchTextColor).toBe(true);
    expect(collectFormulaStrings(ws).some((f) => f.toUpperCase().startsWith('SUM('))).toBe(true);
  });

  it('test_remaining_excel_exports_and_worker_parser', async () => {
    const emp = sampleOfficeEmployee(1, 'NV001', 'Nguyễn Văn An');
    const attRows: OfficeAttendanceRow[] = [
      { employeeId: 1, workDate: '2026-12-01', code: 'X', otNormal: 2, otWeekend: 0, otHoliday: 0, leaveRequestId: null, note: '' },
      { employeeId: 1, workDate: '2026-12-02', code: 'P', otNormal: 0, otWeekend: 0, otHoliday: 0, leaveRequestId: 1, note: '' },
      { employeeId: 1, workDate: '2026-12-03', code: 'M', otNormal: 0, otWeekend: 0, otHoliday: 0, leaveRequestId: null, note: '' },
    ];
    const attOut = path.join(tempDir, 'BangCong_VanPhong_2026-12.xlsx');
    await exportOfficeAttendanceExcel({
      month: '2026-12',
      employees: [emp],
      attendanceRows: attRows,
      standardDays: 27,
      outputPath: attOut,
      company: sampleCompany(),
    });
    expect(fs.existsSync(attOut)).toBe(true);

    const balances: AnnualLeaveBalance[] = [
      {
        employeeId: 1,
        employeeCode: 'NV001',
        employeeName: 'Nguyễn Văn An',
        department: 'Nhân sự',
        year: 2026,
        carryOverDays: 2,
        annualQuotaDays: 12,
        adjustmentDays: 0,
        adjustmentNote: '',
        totalQuota: 14,
        usedDays: 5,
        remainingDays: 9,
      },
    ];
    const requests: LeaveRequest[] = [
      {
        id: 1,
        employeeId: 1,
        employeeCode: 'NV001',
        employeeName: 'Nguyễn Văn An',
        leaveType: 'annual',
        otherRegimePaid: false,
        startDate: '2026-12-02',
        endDate: '2026-12-02',
        session: 'full',
        totalDays: 1,
        reason: 'Việc gia đình',
        status: 'approved',
      },
    ];
    const leaveOut = path.join(tempDir, 'SoPhepNam_2026.xlsx');
    await exportAnnualLeaveExcel({
      year: 2026,
      balances,
      requests,
      outputPath: leaveOut,
      company: sampleCompany(),
    });
    const leaveWb = new ExcelJS.Workbook();
    await leaveWb.xlsx.readFile(leaveOut);
    expect(leaveWb.worksheets.length).toBe(2);

    const { project } = sampleProject();
    const summaryRows: OutsourcedSummaryRow[] = [
      {
        workerId: 10,
        workerCode: 'CN001',
        workerName: 'Lê Văn Cường',
        factoryCardCode: 'THE-01',
        projectId: 1,
        month: '2026-12',
        dayQty: 20,
        nightQty: 5,
        nightShiftCount: 5,
        workDaysCount: 25,
        otNormal: 8,
        otWeekend: 2,
        otHoliday: 0,
        note: '',
      },
    ];
    const projAttOut = path.join(tempDir, 'BangCong_DuAn_NM-ABC_2026-12.xlsx');
    await exportProjectAttendanceExcel({
      project,
      month: '2026-12',
      mode: 'summary',
      workers: [
        {
          id: 10,
          workerCode: 'CN001',
          fullName: 'Lê Văn Cường',
          phone: '',
          citizenId: '',
          bankAccount: '',
          bankName: '',
          status: 'active',
          note: '',
        },
      ],
      assignments: [
        {
          id: 1,
          workerId: 10,
          projectId: 1,
          factoryCardCode: 'THE-01',
          startDate: '2026-01-01',
          endDate: null,
          status: 'active',
          overrideRates: null,
        },
      ],
      summaryRows,
      outputPath: projAttOut,
      company: sampleCompany(),
    });
    expect(fs.existsSync(projAttOut)).toBe(true);

    const advances: SalaryAdvance[] = [
      {
        id: 1,
        scope: 'office',
        employeeId: 1,
        workerId: null,
        projectId: null,
        personCode: 'NV001',
        personName: 'Nguyễn Văn An',
        periodMonth: '2026-12',
        advanceDate: '2026-12-15',
        amount: 2_000_000,
        method: 'bank_transfer',
        status: 'paid',
        note: 'Ứng đợt 1',
      },
    ];
    const advOut = path.join(tempDir, 'SoTamUng_2026-12.xlsx');
    await exportAdvancesExcel({
      month: '2026-12',
      advances,
      outputPath: advOut,
      company: sampleCompany(),
    });
    const advWb = new ExcelJS.Workbook();
    await advWb.xlsx.readFile(advOut);
    expect(advWb.worksheets.length).toBe(2);

    const payslipOut = path.join(tempDir, 'PhieuLuong_VP_2026-12.xlsx');
    await exportPayslipsExcel({
      items: [
        samplePayslip({ personCode: 'NV001', fullName: 'Nguyễn Văn An' }),
        samplePayslip({ personCode: 'NV002', fullName: 'Trần Thị Bình', netPay: 10_000_000, netPayWords: numberToVietnameseWords(10_000_000) }),
      ],
      outputPath: payslipOut,
      pageSize: 'A5',
      roundingStep: 1000,
    });
    const psWb = new ExcelJS.Workbook();
    await psWb.xlsx.readFile(payslipOut);
    expect(psWb.worksheets).toHaveLength(2);
    expect(collectFormulaStrings(psWb.worksheets[0]).some((f) => f.toUpperCase().startsWith('SUM('))).toBe(true);

    // Worker Excel import parser
    const workerImportPath = path.join(tempDir, 'workers.xlsx');
    const wwb = new ExcelJS.Workbook();
    const wws = wwb.addWorksheet('DanhSach');
    wws.addRow(['Mã NV', 'Mã thẻ / Chấm công', 'Họ tên', 'SĐT', 'CCCD', 'STK', 'Ngân hàng', 'Ngày vào', 'Ghi chú']);
    wws.addRow(['CN010', '  ab-123 ', 'Lê Thị Mai', '0909888777', '048123456789', '11223344', 'VPBank', '2026-12-01', 'Ca ngày']);
    await wwb.xlsx.writeFile(workerImportPath);
    const parsedWorkers = await parseWorkerExcelRows(workerImportPath, {
      sheetName: 'DanhSach',
      headerRow: 1,
      workerCodeCol: 'A',
      factoryCardCodeCol: 'B',
      fullNameCol: 'C',
      phoneCol: 'D',
      citizenIdCol: 'E',
      bankAccountCol: 'F',
      bankNameCol: 'G',
      startDateCol: 'H',
      noteCol: 'I',
    });
    expect(parsedWorkers.rows).toHaveLength(1);
    expect(parsedWorkers.rows[0].factoryCardCode).toBe('AB-123');
    expect(parsedWorkers.rows[0].fullName).toBe('Lê Thị Mai');
  });

  it('test_render_payslip_html_includes_vietnamese_words_company_and_page_breaks', () => {
    const p1 = samplePayslip({
      personCode: 'NV001',
      fullName: 'Nguyễn Văn <script>alert(1)</script>',
      netPay: 12_500_000,
    });
    const p2 = samplePayslip({
      scope: 'outsourced',
      personCode: 'CN001',
      factoryCardCode: 'THE-01',
      fullName: 'Lê Văn Cường',
      departmentOrProject: 'Bộ phận / Dự án ABC',
      netPay: 8_200_000,
      netPayWords: numberToVietnameseWords(8_200_000),
    });

    const html = renderPayslipHtmlDocument([p1, p2], sampleCompany(), 'A5', { roundingStep: 1000 });

    expect(html).toContain('Công ty của bạn');
    expect(html).toContain('0401234567');
    expect(html).toContain('PHIẾU LƯƠNG THÁNG 12/2026');
    expect(html).toContain('12.500.000 ₫');
    expect(html).toContain(numberToVietnameseWords(12_500_000));
    expect(html).toContain(numberToVietnameseWords(8_200_000));
    expect(html).toContain('1.000 ₫'); // rounding note when roundingStep === 1000
    expect(html).toContain('@page');
    expect(html).toContain('size: A5');
    expect(html).toContain('page-break-after: always');
    expect(html).toContain('data:font/woff2;base64,'); // offline embedded Be Vietnam Pro font
    expect(html).not.toContain('https://'); // strictly zero external CDN requests
    expect(html).not.toContain('<script>alert(1)</script>'); // HTML escaped!
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    // Verify Windows-safe PDF filename sanitization
    expect(sanitizeFileNamePart('NV:01/A*B?C"D<E>F|G\\H')).toBe('NV_01_A_B_C_D_E_F_G_H');
    expect(
      buildPayslipPdfFilename(
        samplePayslip({ personCode: 'NV/01', fullName: 'Nguyễn Văn: An*' }),
      ),
    ).toBe('PhieuLuong_2026-12_NV_01_Nguyễn_Văn_An.pdf');
  });

  it('test_review_fixes_zero_width_daily_attendance_modes_and_payslip_rounding_guard', async () => {
    // 1. Internal zero-width char inside factory_card_code strips cleanly without inserting a space
    const zwPath = path.join(tempDir, 'partner_zw.xlsx');
    const zwWb = new ExcelJS.Workbook();
    const zwWs = zwWb.addWorksheet('Sheet1');
    zwWs.addRow(['Mã thẻ', 'Họ tên', 'Công ngày', 'Công đêm']);
    zwWs.addRow(['THE\u200B-01', 'Nguyễn Văn Án', '10', '0']);
    zwWs.addRow(['  THE\uFEFF-01\u00A0 ', 'Nguyễn Văn Án', '5', '2']);
    await zwWb.xlsx.writeFile(zwPath);

    const zwPreview = await parsePartnerExcelRows(zwPath, {
      sheetName: 'Sheet1',
      headerRow: 1,
      factoryCardCodeCol: 'A',
      fullNameCol: 'B',
      dayQtyCol: 'C',
      nightQtyCol: 'D',
      nightShiftCountCol: null,
      workDaysCountCol: null,
      otNormalCol: null,
      otWeekendCol: null,
      otHolidayCol: null,
    });
    expect(zwPreview.rows[0].factoryCardCode).toBe('THE-01');
    expect(zwPreview.rows[1].factoryCardCode).toBe('THE-01');
    expect(zwPreview.duplicateGroups).toHaveLength(1);
    expect(zwPreview.duplicateGroups[0].normalizedCardCode).toBe('THE-01');
    expect(zwPreview.duplicateGroups[0].count).toBe(2);

    // 2. exportProjectAttendanceExcel daily mode matches outsourced-repo.ts for shift & hourly + uses 'OFF'
    const worker: OutsourcedWorker = {
      id: 10,
      workerCode: 'CN001',
      fullName: 'Lê Văn Cường',
      phone: '',
      citizenId: '',
      bankAccount: '',
      bankName: '',
      status: 'active',
      note: '',
    };
    const assignment: WorkerProjectAssignment = {
      id: 1,
      workerId: 10,
      projectId: 1,
      factoryCardCode: 'THE-01',
      startDate: '2026-01-01',
      endDate: null,
      status: 'active',
      overrideRates: null,
    };

    const { project: shiftProject } = sampleProject();
    const shiftOut = path.join(tempDir, 'daily_shift.xlsx');
    await exportProjectAttendanceExcel({
      project: shiftProject,
      month: '2026-12',
      mode: 'daily',
      workers: [worker],
      assignments: [assignment],
      dailyRows: [
        { workerId: 10, projectId: 1, workDate: '2026-12-01', shiftType: 'day', dayQty: 1, nightQty: 0, otNormal: 2, otWeekend: 0, otHoliday: 0, note: '' },
        { workerId: 10, projectId: 1, workDate: '2026-12-02', shiftType: 'night', dayQty: 0, nightQty: 1.5, otNormal: 0, otWeekend: 0, otHoliday: 0, note: '' },
        { workerId: 10, projectId: 1, workDate: '2026-12-03', shiftType: 'off', dayQty: 0, nightQty: 0, otNormal: 0, otWeekend: 0, otHoliday: 0, note: '' },
      ],
      outputPath: shiftOut,
    });
    const shiftWb = new ExcelJS.Workbook();
    await shiftWb.xlsx.readFile(shiftOut);
    const shiftWs = shiftWb.worksheets[0];
    // Find worker row (row with workerCode CN001)
    let shiftRow: ExcelJS.Row | undefined;
    shiftWs.eachRow((r) => {
      if (r.getCell(2).value === 'CN001') shiftRow = r;
    });
    expect(shiftRow).toBeDefined();
    expect(shiftRow!.getCell(5 + 2).value).toBe('OFF'); // day 3 is off -> 'OFF', not 'X'
    // Summary columns start at 5 + 31 = 36: [sumDay, sumNight, nightShifts, workDays, ot1, ot2, ot3]
    expect(shiftRow!.getCell(36).value).toBe(1); // sumDay
    expect(shiftRow!.getCell(37).value).toBe(1.5); // sumNight
    expect(shiftRow!.getCell(38).value).toBe(1.5); // nightShifts = sum of nightQty in shift mode
    expect(shiftRow!.getCell(39).value).toBe(2.5); // workDays = sum of dayQty + nightQty in shift mode

    const { project: hourlyProject, rates: hourlyBase } = sampleProject();
    hourlyProject.rateConfig = { ...hourlyBase, calcMode: 'hourly' };
    const hourlyOut = path.join(tempDir, 'daily_hourly.xlsx');
    await exportProjectAttendanceExcel({
      project: hourlyProject,
      month: '2026-12',
      mode: 'daily',
      workers: [worker],
      assignments: [assignment],
      dailyRows: [
        { workerId: 10, projectId: 1, workDate: '2026-12-01', shiftType: 'day', dayQty: 8, nightQty: 0, otNormal: 0, otWeekend: 0, otHoliday: 0, note: '' },
        { workerId: 10, projectId: 1, workDate: '2026-12-02', shiftType: 'night', dayQty: 0, nightQty: 0, otNormal: 0, otWeekend: 0, otHoliday: 0, note: '' }, // nightQty === 0 -> not a night shift or work day
        { workerId: 10, projectId: 1, workDate: '2026-12-03', shiftType: 'night', dayQty: 0, nightQty: 8, otNormal: 0, otWeekend: 0, otHoliday: 0, note: '' },
        { workerId: 10, projectId: 1, workDate: '2026-12-04', shiftType: 'day', dayQty: 4, nightQty: 4, otNormal: 0, otWeekend: 0, otHoliday: 0, note: '' }, // shiftType === 'day' -> does not increment nightShifts in hourly mode
        { workerId: 10, projectId: 1, workDate: '2026-12-05', shiftType: 'off', dayQty: 0, nightQty: 0, otNormal: 0, otWeekend: 0, otHoliday: 0, note: '' },
      ],
      outputPath: hourlyOut,
    });
    const hourlyWb = new ExcelJS.Workbook();
    await hourlyWb.xlsx.readFile(hourlyOut);
    const hourlyWs = hourlyWb.worksheets[0];
    let hourlyRow: ExcelJS.Row | undefined;
    hourlyWs.eachRow((r) => {
      if (r.getCell(2).value === 'CN001') hourlyRow = r;
    });
    expect(hourlyRow).toBeDefined();
    expect(hourlyRow!.getCell(5 + 4).value).toBe('OFF');
    expect(hourlyRow!.getCell(36).value).toBe(12); // sumDay
    expect(hourlyRow!.getCell(37).value).toBe(12); // sumNight
    expect(hourlyRow!.getCell(38).value).toBe(1); // nightShifts: only 2026-12-03 (shiftType==='night' && nightQty>0)
    expect(hourlyRow!.getCell(39).value).toBe(3); // workDays: 12-01, 12-03, 12-04

    // 3. exportPayslipsExcel uses ROUND(...,-3) when roundingStep === 1000 and rejects empty items
    await expect(
      exportPayslipsExcel({
        items: [],
        outputPath: path.join(tempDir, 'empty_payslips.xlsx'),
      }),
    ).rejects.toThrow();

    const roundedOut = path.join(tempDir, 'rounded_payslip.xlsx');
    await exportPayslipsExcel({
      items: [
        samplePayslip({
          grossPay: 14_000_400,
          totalDeductions: 1_500_000,
          netPay: 12_500_000,
          incomeLines: [{ label: 'Lương theo công', formula: '', amount: 14_000_400, category: 'income' }],
          deductionLines: [{ label: 'Tạm ứng', formula: '', amount: 1_500_000, category: 'deduction' }],
        }),
      ],
      outputPath: roundedOut,
      roundingStep: 1000,
    });
    const rWb = new ExcelJS.Workbook();
    await rWb.xlsx.readFile(roundedOut);
    const formulas = collectFormulaStrings(rWb.worksheets[0]);
    expect(formulas.some((f) => /^ROUND\(C\d+-F\d+,-3\)$/.test(f))).toBe(true);
  });

  it('test_payslip_html_csp_break_inside_and_strict_logo_validation', () => {
    // 1. Offline CSP meta tag and break-inside rules
    const baseHtml = renderPayslipHtmlDocument([samplePayslip()], sampleCompany(), 'A5');
    expect(baseHtml).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:;" />`,
    );
    expect(baseHtml).toContain('break-inside: avoid;');

    // 2. Reject SVG files, SVG data URIs, file:// URIs, relative paths, UNC paths, and renamed non-image files
    const svgPath = path.join(tempDir, 'evil.svg');
    fs.writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf-8');
    expect(readSafeImageDataUrl(svgPath)).toBeNull();
    expect(readSafeImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeNull();
    expect(readSafeImageDataUrl('file:///C:/Windows/System32/drivers/etc/hosts')).toBeNull();
    expect(readSafeImageDataUrl('\\\\server\\share\\logo.png')).toBeNull();
    expect(readSafeImageDataUrl('relative/logo.png')).toBeNull();
    expect(readSafeImageDataUrl(12345)).toBeNull();

    const fakePngPath = path.join(tempDir, 'fake.png');
    fs.writeFileSync(fakePngPath, 'not a real png header', 'utf-8');
    expect(readSafeImageDataUrl(fakePngPath)).toBeNull();

    const fakeCompany = { ...sampleCompany(), logoPath: fakePngPath };
    const fakeHtml = renderPayslipHtmlDocument(
      [samplePayslip({ company: fakeCompany })],
      fakeCompany,
      'A4',
    );
    expect(fakeHtml).toContain('class="brand-monogram"');
    expect(fakeHtml).not.toContain('class="brand-logo"');

    // 3. Accept valid PNG magic bytes (1x1 transparent PNG)
    const validPngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    );
    const validPngPath = path.join(tempDir, 'valid.png');
    fs.writeFileSync(validPngPath, validPngBytes);
    const dataUrl = readSafeImageDataUrl(validPngPath);
    expect(dataUrl).toMatch(/^data:image\/png;base64,/);

    const logoCompany = { ...sampleCompany(), logoPath: validPngPath };
    const logoHtml = renderPayslipHtmlDocument(
      [samplePayslip({ company: logoCompany })],
      logoCompany,
      'A4',
    );
    expect(logoHtml).toContain('class="brand-logo"');
    expect(logoHtml).toContain('data:image/png;base64,');

    // Valid base64 PNG data URI is accepted
    expect(readSafeImageDataUrl(`data:image/png;base64,${validPngBytes.toString('base64')}`)).toMatch(
      /^data:image\/png;base64,/,
    );
  });
});
