import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { formatDateVi, listMonthDates } from '../../shared/date-utils';
import { numberToVietnameseWords } from '../../shared/number-to-vi-words';
import type {
  AnnualLeaveBalance,
  CompanyInfo,
  LeaveRequest,
  LeaveSession,
  LeaveStatus,
  LeaveType,
  MatchStatus,
  OfficeAttendanceCode,
  OfficeAttendanceRow,
  OfficeEmployee,
  OfficePayrollRow,
  OutsourcedAttendanceMode,
  OutsourcedDailyRow,
  OutsourcedPayrollRow,
  OutsourcedSummaryRow,
  OutsourcedWorker,
  PartnerColumnMapping,
  PartnerDuplicateGroup,
  PartnerImportPreview,
  PartnerImportRowRaw,
  PartnerReconciliationRow,
  PayslipViewData,
  Project,
  ProjectCostSummary,
  ProjectExtraCost,
  ReconciliationResolution,
  RoundingStep,
  SalaryAdvance,
  WorkerColumnMapping,
  WorkerImportPreview,
  WorkerImportRowRaw,
  WorkerProjectAssignment,
} from '../../shared/types';
export type { WorkerColumnMapping, WorkerImportPreview, WorkerImportRowRaw };
import { normalizeCardCode, normalizeVietnameseName } from '../db/outsourced-repo';

/* ==================== BRAND STYLE CONSTANTS ==================== */

const BRAND_GREEN = 'FF1B365D';
const BRAND_GREEN_SOFT = 'FFEBF2FA';
const BRAND_GREEN_TEXT = 'FF2B548E';
const TEXT_PRIMARY = 'FF14261C';
const TEXT_MUTED = 'FF5B6F63';
const BORDER_LIGHT = 'FFE2EBE5';
const MISMATCH_BG = 'FFFFF1E8';
const MISMATCH_TEXT = 'FFC2410C';
const WARN_BG = 'FFFEF6E6';
const WARN_TEXT = 'FFB45309';
const NEUTRAL_BG = 'FFF1F5F9';
const NEUTRAL_TEXT = 'FF64748B';
const WHITE = 'FFFFFFFF';

const CURRENCY_FMT = '#,##0';
const QTY_FMT = '#,##0.##';
const PERCENT_FMT = '0.0"%"';

const FONT_NAME = 'Be Vietnam Pro';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: BORDER_LIGHT } },
  left: { style: 'thin', color: { argb: BORDER_LIGHT } },
  bottom: { style: 'thin', color: { argb: BORDER_LIGHT } },
  right: { style: 'thin', color: { argb: BORDER_LIGHT } },
};

const TOTAL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: BRAND_GREEN } },
  left: { style: 'thin', color: { argb: BORDER_LIGHT } },
  bottom: { style: 'double', color: { argb: BRAND_GREEN } },
  right: { style: 'thin', color: { argb: BORDER_LIGHT } },
};

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: BRAND_GREEN },
};

const TOTAL_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: BRAND_GREEN_SOFT },
};

const MISMATCH_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: MISMATCH_BG },
};

const SUBHEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF2B548E' },
};

/* ==================== PUBLIC TYPES ==================== */

export type ImportTemplateKind = 'office_attendance' | 'workers' | 'partner_attendance';

export interface ExcelWorkbookInspection {
  filePath: string;
  sheets: string[];
  selectedSheet: string;
  headers: Array<{ col: string; label: string }>;
  previewRows: Array<{ rowNumber: number; cells: Record<string, string> }>;
  rowCount: number;
}

/* ==================== LOW-LEVEL EXCEL HELPERS ==================== */

function ensureParentDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (dir && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function colIndexToLetter(index: number): string {
  let num = index;
  let result = '';
  while (num > 0) {
    const rem = (num - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    num = Math.floor((num - 1) / 26);
  }
  return result || 'A';
}

function colLetterToIndex(col: string | null | undefined): number | null {
  if (!col) return null;
  const cleaned = col.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(cleaned)) return null;
  let idx = 0;
  for (let i = 0; i < cleaned.length; i++) {
    idx = idx * 26 + (cleaned.charCodeAt(i) - 64);
  }
  return idx > 0 ? idx : null;
}

function formatMonthVi(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  return m ? `${m[2]}/${m[1]}` : month;
}

function styleHeaderCell(cell: ExcelJS.Cell, fill: ExcelJS.Fill = HEADER_FILL): void {
  cell.fill = fill;
  cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: WHITE } };
  cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  cell.border = THIN_BORDER;
}

function styleDataCell(
  cell: ExcelJS.Cell,
  options?: {
    align?: 'left' | 'center' | 'right';
    numFmt?: string;
    bold?: boolean;
    color?: string;
    fill?: ExcelJS.Fill;
    wrapText?: boolean;
  },
): void {
  cell.font = {
    name: FONT_NAME,
    size: 10,
    bold: options?.bold ?? false,
    color: { argb: options?.color ?? TEXT_PRIMARY },
  };
  cell.alignment = {
    vertical: 'middle',
    horizontal: options?.align ?? 'left',
    wrapText: options?.wrapText ?? false,
  };
  cell.border = THIN_BORDER;
  if (options?.numFmt) {
    cell.numFmt = options.numFmt;
  }
  if (options?.fill) {
    cell.fill = options.fill;
  }
}

function styleTotalCell(
  cell: ExcelJS.Cell,
  options?: { align?: 'left' | 'center' | 'right'; numFmt?: string },
): void {
  cell.fill = TOTAL_FILL;
  cell.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: TEXT_PRIMARY } };
  cell.alignment = { vertical: 'middle', horizontal: options?.align ?? 'right' };
  cell.border = TOTAL_BORDER;
  if (options?.numFmt) {
    cell.numFmt = options.numFmt;
  }
}

function addTitleBlock(
  ws: ExcelJS.Worksheet,
  title: string,
  subtitle: string,
  totalCols: number,
  company?: CompanyInfo,
): number {
  const endCol = colIndexToLetter(Math.max(1, totalCols));
  if (company?.name) {
    ws.mergeCells(`A1:${endCol}1`);
    const c = ws.getCell('A1');
    c.value = company.name.toUpperCase();
    c.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: BRAND_GREEN } };
    c.alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getRow(1).height = 20;

    ws.mergeCells(`A2:${endCol}2`);
    const t = ws.getCell('A2');
    t.value = title;
    t.font = { name: FONT_NAME, size: 14, bold: true, color: { argb: TEXT_PRIMARY } };
    t.alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getRow(2).height = 26;

    ws.mergeCells(`A3:${endCol}3`);
    const s = ws.getCell('A3');
    s.value = subtitle;
    s.font = { name: FONT_NAME, size: 9, italic: true, color: { argb: TEXT_MUTED } };
    s.alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getRow(3).height = 18;
    return 4;
  }

  ws.mergeCells(`A1:${endCol}1`);
  const t = ws.getCell('A1');
  t.value = title;
  t.font = { name: FONT_NAME, size: 14, bold: true, color: { argb: BRAND_GREEN } };
  t.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 26;

  ws.mergeCells(`A2:${endCol}2`);
  const s = ws.getCell('A2');
  s.value = subtitle;
  s.font = { name: FONT_NAME, size: 9, italic: true, color: { argb: TEXT_MUTED } };
  s.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(2).height = 18;
  return 3;
}

function autoFitColumns(
  ws: ExcelJS.Worksheet,
  options?: { minWidth?: number; maxWidth?: number; startRow?: number; fixedWidths?: Record<number, number> },
): void {
  const minW = options?.minWidth ?? 10;
  const maxW = options?.maxWidth ?? 42;
  const startRow = options?.startRow ?? 1;
  const maxCol = ws.columnCount;

  for (let colIdx = 1; colIdx <= maxCol; colIdx++) {
    if (options?.fixedWidths && options.fixedWidths[colIdx] !== undefined) {
      ws.getColumn(colIdx).width = options.fixedWidths[colIdx];
      continue;
    }
    let widest = minW;
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber < startRow) return;
      const cell = row.getCell(colIdx);
      if (cell.isMerged && cell.master !== cell) return;
      const val = cell.value;
      if (val === null || val === undefined) return;
      let len = 0;
      if (typeof val === 'object' && 'formula' in val) {
        len = String(val.result ?? '123456789').length + 3;
      } else if (typeof val === 'number') {
        len = Math.max(String(Math.round(val)).length + 3, 8);
      } else {
        const text = String(val);
        len = Math.max(...text.split('\n').map((line) => line.length));
      }
      if (len + 3 > widest) widest = len + 3;
    });
    ws.getColumn(colIdx).width = Math.min(maxW, Math.max(minW, widest));
  }
}

function sanitizeSheetName(raw: string, used: Set<string>): string {
  const cleaned = (raw || 'PhieuLuong')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31) || 'PhieuLuong';

  let candidate = cleaned;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tail = ` ${suffix}`;
    candidate = cleaned.slice(0, Math.max(1, 31 - tail.length)) + tail;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function setSumFormulaCell(
  row: ExcelJS.Row,
  colIdx: number,
  startDataRow: number,
  endDataRow: number,
  numFmt: string,
  fallbackResult: number,
): void {
  const cell = row.getCell(colIdx);
  const colLetter = colIndexToLetter(colIdx);
  if (endDataRow >= startDataRow) {
    cell.value = {
      formula: `SUM(${colLetter}${startDataRow}:${colLetter}${endDataRow})`,
      result: fallbackResult,
    };
  } else {
    cell.value = 0;
  }
  styleTotalCell(cell, { align: 'right', numFmt });
}

function leaveTypeLabel(t: LeaveType): string {
  switch (t) {
    case 'annual':
      return 'Phép năm';
    case 'unpaid':
      return 'Không lương';
    case 'other_regime':
      return 'Chế độ khác';
  }
}

function leaveSessionLabel(s: LeaveSession): string {
  switch (s) {
    case 'full':
      return 'Cả ngày';
    case 'morning':
      return 'Buổi sáng';
    case 'afternoon':
      return 'Buổi chiều';
  }
}

function leaveStatusLabel(s: LeaveStatus): string {
  switch (s) {
    case 'pending':
      return 'Chờ duyệt';
    case 'approved':
      return 'Đã duyệt';
    case 'rejected':
      return 'Từ chối';
    case 'cancelled':
      return 'Đã hủy';
  }
}

function matchStatusLabel(s: MatchStatus): string {
  switch (s) {
    case 'matched':
      return 'Khớp';
    case 'mismatch':
      return 'Lệch';
    case 'only_vb':
      return 'Chỉ có ở nội bộ';
    case 'only_partner':
      return 'Chỉ có ở Đối tác';
  }
}

function resolutionLabel(r: ReconciliationResolution): string {
  switch (r) {
    case 'use_vb':
      return 'Lấy theo nội bộ';
    case 'use_partner':
      return 'Lấy theo Đối tác';
    case 'manual':
      return 'Chốt thủ công';
  }
}

/* ==================== CELL PARSING & NORMALIZATION (MESSY EXCEL) ==================== */

const ZERO_WIDTH_CHARS = /[\u200B-\u200D\uFEFF]/g;
const NBSP_CHAR = /\u00A0/g;

function unwrapExcelCellValue(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if ('richText' in value && Array.isArray(value.richText)) {
    return value.richText.map((part) => part.text ?? '').join('');
  }
  if ('hyperlink' in value && 'text' in value) {
    return value.text ?? '';
  }
  if ('formula' in value || 'sharedFormula' in value) {
    const fVal = value as ExcelJS.CellFormulaValue & { sharedFormula?: string };
    return fVal.result !== undefined ? fVal.result : null;
  }
  if ('error' in value) {
    return null;
  }
  return null;
}

function extractCellText(value: ExcelJS.CellValue): string {
  const raw = unwrapExcelCellValue(value);
  if (raw === null || raw === undefined) return '';
  if (raw instanceof Date) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(raw)
    .replace(ZERO_WIDTH_CHARS, '')
    .replace(NBSP_CHAR, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeFactoryCardCode(value: ExcelJS.CellValue): string {
  const text = extractCellText(value);
  return normalizeCardCode(text);
}

/**
 * Safely parses numeric values from messy Vietnamese/English Excel cells:
 * - Handles Excel formula result objects ({ formula, result })
 * - Handles comma decimals ("26,5", " 12,0 ")
 * - Handles mixed thousands/decimals ("1.234,5", "1,234.5", "1.250.000", "1,250,000")
 * - Returns null for blanks, dashes, "N/A", or arbitrary text (never NaN)
 */
export function parseFlexibleNumber(value: ExcelJS.CellValue): number | null {
  const raw = unwrapExcelCellValue(value);
  if (raw === null || raw === undefined || typeof raw === 'boolean' || raw instanceof Date) {
    return null;
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }

  const cleaned = String(raw)
    .replace(ZERO_WIDTH_CHARS, '')
    .replace(NBSP_CHAR, '')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned) return null;

  const lower = cleaned.toLowerCase();
  if (lower === '-' || lower === '—' || lower === 'n/a' || lower === 'na' || lower === 'null' || lower === 'none') {
    return null;
  }

  let normalized = cleaned;
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(cleaned)) {
    // Vietnamese thousands (.) + decimal (,) e.g. "1.234,5"
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(cleaned)) {
    // US thousands (,) + decimal (.) e.g. "1,234.5"
    normalized = cleaned.replace(/,/g, '');
  } else if (/^-?\d{1,3}(\.\d{3}){2,}$/.test(cleaned)) {
    // Multiple dot thousands e.g. "1.250.000"
    normalized = cleaned.replace(/\./g, '');
  } else if (/^-?\d{1,3}(,\d{3}){2,}$/.test(cleaned)) {
    // Multiple comma thousands e.g. "1,250,000"
    normalized = cleaned.replace(/,/g, '');
  } else if (cleaned.includes(',') && !cleaned.includes('.')) {
    // Comma decimal e.g. "26,5", "12,0"
    normalized = cleaned.replace(',', '.');
  }

  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    return null;
  }
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function parseRequiredNumber(value: ExcelJS.CellValue): number {
  return parseFlexibleNumber(value) ?? 0;
}

/* ==================== HEADER DETECTION & INSPECTION ==================== */

function readSheetHeaders(ws: ExcelJS.Worksheet, headerRow: number): Array<{ col: string; label: string }> {
  const row = ws.getRow(headerRow);
  const headers: Array<{ col: string; label: string }> = [];
  const colCount = Math.max(ws.columnCount, row.cellCount);
  for (let c = 1; c <= colCount; c++) {
    const label = extractCellText(row.getCell(c).value);
    if (label) {
      headers.push({ col: colIndexToLetter(c), label });
    }
  }
  return headers;
}

function findColumnByKeywords(
  headers: Array<{ col: string; label: string }>,
  keywords: string[],
  usedCols: Set<string>,
): string | null {
  const normalizedHeaders = headers.map((h) => ({
    col: h.col,
    norm: normalizeVietnameseName(h.label),
  }));
  for (const kw of keywords) {
    const kwNorm = normalizeVietnameseName(kw);
    const hit = normalizedHeaders.find((h) => !usedCols.has(h.col) && h.norm.includes(kwNorm));
    if (hit) {
      usedCols.add(hit.col);
      return hit.col;
    }
  }
  return null;
}

function suggestPartnerMapping(
  sheetName: string,
  headerRow: number,
  headers: Array<{ col: string; label: string }>,
): PartnerColumnMapping {
  const used = new Set<string>();
  return {
    sheetName,
    headerRow,
    factoryCardCodeCol: findColumnByKeywords(headers, ['ma the', 'card', 'the nha may', 'id the'], used),
    fullNameCol: findColumnByKeywords(headers, ['ho va ten', 'ho ten', 'ten cong nhan', 'ten'], used),
    dayQtyCol: findColumnByKeywords(headers, ['cong ngay', 'gio ngay', 'ca ngay', 'day'], used),
    nightQtyCol: findColumnByKeywords(headers, ['cong dem', 'gio dem', 'ca dem', 'night'], used),
    nightShiftCountCol: findColumnByKeywords(headers, ['so ca dem', 'dem ca', 'night shift'], used),
    workDaysCountCol: findColumnByKeywords(headers, ['so ngay di lam', 'ngay di lam', 'so ngay cong', 'ngay lam'], used),
    otNormalCol: findColumnByKeywords(headers, ['ot 150', 'ot thuong', 'tang ca thuong', '150%'], used),
    otWeekendCol: findColumnByKeywords(headers, ['ot 200', 'ot dem', 'ot cn', 'chu nhat', '200%'], used),
    otHolidayCol: findColumnByKeywords(headers, ['ot 300', 'ot le', 'ngay le', '300%'], used),
  };
}

function suggestWorkerMapping(
  sheetName: string,
  headerRow: number,
  headers: Array<{ col: string; label: string }>,
): WorkerColumnMapping {
  const used = new Set<string>();
  return {
    sheetName,
    headerRow,
    workerCodeCol: findColumnByKeywords(headers, ['ma nv', 'ma cong nhan', 'worker code'], used),
    factoryCardCodeCol: findColumnByKeywords(headers, ['ma the', 'card', 'the nha may'], used),
    fullNameCol: findColumnByKeywords(headers, ['ho va ten', 'ho ten', 'ten'], used),
    phoneCol: findColumnByKeywords(headers, ['sdt', 'dien thoai', 'so dien thoai', 'phone'], used),
    citizenIdCol: findColumnByKeywords(headers, ['cccd', 'cmnd', 'can cuoc'], used),
    bankAccountCol: findColumnByKeywords(headers, ['stk', 'so tai khoan', 'tai khoan'], used),
    bankNameCol: findColumnByKeywords(headers, ['ngan hang', 'bank'], used),
    startDateCol: findColumnByKeywords(headers, ['ngay vao', 'start date'], used),
    noteCol: findColumnByKeywords(headers, ['ghi chu', 'note'], used),
  };
}

export async function inspectExcelWorkbook(
  filePath: string,
  sheetName?: string,
  maxPreviewRows = 15,
): Promise<ExcelWorkbookInspection> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const sheets = wb.worksheets.map((s) => s.name);
  if (sheets.length === 0) {
    return {
      filePath,
      sheets: [],
      selectedSheet: '',
      headers: [],
      previewRows: [],
      rowCount: 0,
    };
  }

  const ws = (sheetName ? wb.getWorksheet(sheetName) : undefined) ?? wb.worksheets[0];
  const selectedSheet = ws.name;
  const maxCol = Math.min(ws.columnCount, 50);
  const previewRows: Array<{ rowNumber: number; cells: Record<string, string> }> = [];
  const limit = Math.min(ws.rowCount, maxPreviewRows);

  for (let r = 1; r <= limit; r++) {
    const row = ws.getRow(r);
    const cells: Record<string, string> = {};
    let hasContent = false;
    for (let c = 1; c <= maxCol; c++) {
      const text = extractCellText(row.getCell(c).value);
      if (text) {
        cells[colIndexToLetter(c)] = text;
        hasContent = true;
      }
    }
    if (hasContent) {
      previewRows.push({ rowNumber: r, cells });
    }
  }

  const headerRow = previewRows[0]?.rowNumber ?? 1;
  const headers = readSheetHeaders(ws, headerRow);

  return {
    filePath,
    sheets,
    selectedSheet,
    headers,
    previewRows,
    rowCount: ws.rowCount,
  };
}

export async function parsePartnerExcelRows(
  filePath: string,
  mapping: PartnerColumnMapping,
): Promise<PartnerImportPreview> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const sheets = wb.worksheets.map((s) => s.name);
  const ws = wb.getWorksheet(mapping.sheetName) ?? wb.worksheets[0];
  if (!ws) {
    return {
      filePath,
      sheets,
      selectedSheet: '',
      headers: [],
      suggestedMapping: mapping,
      rows: [],
      duplicateGroups: [],
      warnings: ['File Excel không có sheet nào.'],
    };
  }

  const headerRow = Math.max(1, Math.floor(mapping.headerRow || 1));
  const headers = readSheetHeaders(ws, headerRow);
  const suggestedMapping = suggestPartnerMapping(ws.name, headerRow, headers);

  const cardIdx = colLetterToIndex(mapping.factoryCardCodeCol);
  const nameIdx = colLetterToIndex(mapping.fullNameCol);
  const dayIdx = colLetterToIndex(mapping.dayQtyCol);
  const nightIdx = colLetterToIndex(mapping.nightQtyCol);
  const nightShiftIdx = colLetterToIndex(mapping.nightShiftCountCol);
  const workDaysIdx = colLetterToIndex(mapping.workDaysCountCol);
  const ot1Idx = colLetterToIndex(mapping.otNormalCol);
  const ot2Idx = colLetterToIndex(mapping.otWeekendCol);
  const ot3Idx = colLetterToIndex(mapping.otHolidayCol);

  const rows: PartnerImportRowRaw[] = [];
  const warnings: string[] = [];

  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const factoryCardCode = cardIdx ? normalizeFactoryCardCode(row.getCell(cardIdx).value) : '';
    const partnerName = nameIdx ? extractCellText(row.getCell(nameIdx).value) : '';

    // Skip empty trailing rows or pure total summary rows without card code
    if (!factoryCardCode && !partnerName) {
      continue;
    }
    const normName = normalizeVietnameseName(partnerName);
    if (!factoryCardCode && (normName === 'tong cong' || normName === 'tong' || normName === 'total')) {
      continue;
    }

    const dayQty = dayIdx ? parseRequiredNumber(row.getCell(dayIdx).value) : 0;
    const nightQty = nightIdx ? parseRequiredNumber(row.getCell(nightIdx).value) : 0;
    const nightShiftCount = nightShiftIdx ? parseFlexibleNumber(row.getCell(nightShiftIdx).value) : null;
    const workDaysCount = workDaysIdx ? parseFlexibleNumber(row.getCell(workDaysIdx).value) : null;
    const otNormal = ot1Idx ? parseRequiredNumber(row.getCell(ot1Idx).value) : 0;
    const otWeekend = ot2Idx ? parseRequiredNumber(row.getCell(ot2Idx).value) : 0;
    const otHoliday = ot3Idx ? parseRequiredNumber(row.getCell(ot3Idx).value) : 0;

    rows.push({
      rowIndex: r,
      factoryCardCode,
      partnerName,
      dayQty,
      nightQty,
      nightShiftCount,
      workDaysCount,
      otNormal,
      otWeekend,
      otHoliday,
    });
  }

  // Detect duplicate normalized card codes
  const byCard = new Map<string, PartnerImportRowRaw[]>();
  for (const row of rows) {
    if (!row.factoryCardCode) continue;
    const list = byCard.get(row.factoryCardCode) ?? [];
    list.push(row);
    byCard.set(row.factoryCardCode, list);
  }

  const duplicateGroups: PartnerDuplicateGroup[] = [];
  for (const [normalizedCardCode, groupRows] of byCard.entries()) {
    if (groupRows.length > 1) {
      duplicateGroups.push({
        normalizedCardCode,
        count: groupRows.length,
        rows: groupRows,
      });
    }
  }

  if (duplicateGroups.length > 0) {
    const summaryText = duplicateGroups
      .map((g) => `${g.normalizedCardCode} (${g.count} dòng)`)
      .join(', ');
    warnings.push(`Phát hiện mã thẻ trùng lặp: ${summaryText}.`);
  }

  const missingCardCount = rows.filter((r) => !r.factoryCardCode).length;
  if (missingCardCount > 0) {
    warnings.push(`Có ${missingCardCount} dòng không có mã thẻ / chấm công (sẽ khớp gợi ý theo họ tên).`);
  }

  return {
    filePath,
    sheets,
    selectedSheet: ws.name,
    headers,
    suggestedMapping,
    rows,
    duplicateGroups,
    warnings,
  };
}

export async function parseWorkerExcelRows(
  filePath: string,
  mapping: WorkerColumnMapping,
): Promise<WorkerImportPreview> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const sheets = wb.worksheets.map((s) => s.name);
  const ws = wb.getWorksheet(mapping.sheetName) ?? wb.worksheets[0];
  if (!ws) {
    return {
      filePath,
      sheets,
      selectedSheet: '',
      headers: [],
      suggestedMapping: mapping,
      rows: [],
      warnings: ['File Excel không có sheet nào.'],
    };
  }

  const headerRow = Math.max(1, Math.floor(mapping.headerRow || 1));
  const headers = readSheetHeaders(ws, headerRow);
  const suggestedMapping = suggestWorkerMapping(ws.name, headerRow, headers);

  const codeIdx = colLetterToIndex(mapping.workerCodeCol);
  const cardIdx = colLetterToIndex(mapping.factoryCardCodeCol);
  const nameIdx = colLetterToIndex(mapping.fullNameCol);
  const phoneIdx = colLetterToIndex(mapping.phoneCol);
  const cccdIdx = colLetterToIndex(mapping.citizenIdCol);
  const stkIdx = colLetterToIndex(mapping.bankAccountCol);
  const bankIdx = colLetterToIndex(mapping.bankNameCol);
  const startIdx = colLetterToIndex(mapping.startDateCol);
  const noteIdx = colLetterToIndex(mapping.noteCol);

  const rows: WorkerImportRowRaw[] = [];
  const warnings: string[] = [];
  const seenCards = new Set<string>();
  const duplicateCards = new Set<string>();

  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const workerCode = codeIdx ? extractCellText(row.getCell(codeIdx).value).toUpperCase() : '';
    const factoryCardCode = cardIdx ? normalizeFactoryCardCode(row.getCell(cardIdx).value) : '';
    const fullName = nameIdx ? extractCellText(row.getCell(nameIdx).value) : '';

    if (!workerCode && !factoryCardCode && !fullName) {
      continue;
    }

    if (factoryCardCode) {
      if (seenCards.has(factoryCardCode)) {
        duplicateCards.add(factoryCardCode);
      } else {
        seenCards.add(factoryCardCode);
      }
    }

    rows.push({
      rowIndex: r,
      workerCode,
      factoryCardCode,
      fullName,
      phone: phoneIdx ? extractCellText(row.getCell(phoneIdx).value) : '',
      citizenId: cccdIdx ? extractCellText(row.getCell(cccdIdx).value) : '',
      bankAccount: stkIdx ? extractCellText(row.getCell(stkIdx).value) : '',
      bankName: bankIdx ? extractCellText(row.getCell(bankIdx).value) : '',
      startDate: startIdx ? extractCellText(row.getCell(startIdx).value) : '',
      note: noteIdx ? extractCellText(row.getCell(noteIdx).value) : '',
    });
  }

  if (duplicateCards.size > 0) {
    warnings.push(`Mã thẻ trùng trong file: ${Array.from(duplicateCards).join(', ')}.`);
  }

  return {
    filePath,
    sheets,
    selectedSheet: ws.name,
    headers,
    suggestedMapping,
    rows,
    warnings,
  };
}

/* ==================== 3 BLANK IMPORT TEMPLATES ==================== */

export async function exportImportTemplate(
  kind: ImportTemplateKind,
  outputPath: string,
): Promise<string> {
  ensureParentDir(outputPath);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR Manager Community';

  if (kind === 'office_attendance') {
    const ws = wb.addWorksheet('BangCongVP');
    const headers = [
      'Mã NV',
      'Họ tên',
      'Phòng ban',
      ...Array.from({ length: 31 }, (_, i) => String(i + 1)),
      'OT thường (giờ)',
      'OT CN (giờ)',
      'OT Lễ (giờ)',
      'Ghi chú',
    ];
    const startRow = addTitleBlock(
      ws,
      'MẪU IMPORT BẢNG CHẤM CÔNG VĂN PHÒNG',
      'Ký hiệu hợp lệ: X (đủ công), N (nửa công), P (phép năm), P/2 (nửa công + nửa phép), L (lễ), CD (chế độ), KL (không lương), M (đi muộn).',
      headers.length,
    );
    const hRow = ws.getRow(startRow);
    hRow.height = 30;
    headers.forEach((h, i) => {
      const cell = hRow.getCell(i + 1);
      cell.value = h;
      styleHeaderCell(cell);
    });
    // Blank guide row
    const blankRow = ws.getRow(startRow + 1);
    headers.forEach((_, i) => styleDataCell(blankRow.getCell(i + 1), { align: 'center' }));
    ws.views = [{ state: 'frozen', xSplit: 3, ySplit: startRow }];
    const fixedWidths: Record<number, number> = { 1: 12, 2: 24, 3: 18 };
    for (let d = 4; d <= 34; d++) fixedWidths[d] = 5;
    autoFitColumns(ws, { startRow, fixedWidths });
  } else if (kind === 'workers') {
    const ws = wb.addWorksheet('DanhSachCongNhan');
    const headers = [
      'Mã NV',
      'Mã thẻ / Chấm công',
      'Họ tên',
      'SĐT',
      'CCCD',
      'STK ngân hàng',
      'Ngân hàng',
      'Ngày vào (YYYY-MM-DD)',
      'Ghi chú',
    ];
    const startRow = addTitleBlock(
      ws,
      'MẪU IMPORT DANH SÁCH LAO ĐỘNG CUNG ỨNG',
      'Để trống Mã NV nếu muốn phần mềm tự sinh mã CNxxx. Bắt buộc nhập Họ tên và Mã thẻ / Chấm công.',
      headers.length,
    );
    const hRow = ws.getRow(startRow);
    hRow.height = 30;
    headers.forEach((h, i) => {
      const cell = hRow.getCell(i + 1);
      cell.value = h;
      styleHeaderCell(cell);
    });
    const blankRow = ws.getRow(startRow + 1);
    headers.forEach((_, i) => styleDataCell(blankRow.getCell(i + 1)));
    ws.views = [{ state: 'frozen', xSplit: 0, ySplit: startRow }];
    autoFitColumns(ws, { startRow, minWidth: 16 });
  } else {
    const ws = wb.addWorksheet('CongDoiTac');
    const headers = [
      'Mã thẻ / Chấm công',
      'Họ tên',
      'Công/Giờ ngày',
      'Công/Giờ đêm',
      'Số ca đêm',
      'Số ngày đi làm',
      'OT 150%',
      'OT 200%',
      'OT 300%',
      'Ghi chú',
    ];
    const startRow = addTitleBlock(
      ws,
      'MẪU BẢNG CÔNG ĐỐI TÁC GỬI VỀ',
      'Cột "Số ca đêm" và "Số ngày đi làm" chỉ cần điền khi dự án tính lương theo Giờ (Hourly).',
      headers.length,
    );
    const hRow = ws.getRow(startRow);
    hRow.height = 30;
    headers.forEach((h, i) => {
      const cell = hRow.getCell(i + 1);
      cell.value = h;
      styleHeaderCell(cell);
    });
    const blankRow = ws.getRow(startRow + 1);
    headers.forEach((_, i) => {
      const isNum = i >= 2 && i <= 8;
      styleDataCell(blankRow.getCell(i + 1), {
        align: isNum ? 'right' : 'left',
        numFmt: isNum ? QTY_FMT : undefined,
      });
    });
    ws.views = [{ state: 'frozen', xSplit: 0, ySplit: startRow }];
    autoFitColumns(ws, { startRow, minWidth: 15 });
  }

  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}

/* ==================== 8 BRANDED EXCEL EXPORTS ==================== */

/** 1. BangCong_VanPhong_YYYY-MM.xlsx */
export async function exportOfficeAttendanceExcel(params: {
  month: string;
  employees: OfficeEmployee[];
  attendanceRows: OfficeAttendanceRow[];
  standardDays: number;
  outputPath: string;
  company?: CompanyInfo;
}): Promise<string> {
  const { month, employees, attendanceRows, standardDays, outputPath, company } = params;
  ensureParentDir(outputPath);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR Manager Community';
  const ws = wb.addWorksheet('Bang cong VP');

  const dates = listMonthDates(month);
  const dayCount = dates.length || 31;
  const headers = [
    'STT',
    'Mã NV',
    'Họ tên',
    'Phòng ban',
    ...dates.map((d) => String(Number(d.slice(8, 10)))),
    'X',
    'N',
    'P',
    'L',
    'CD',
    'KL',
    'M',
    'Tổng công hưởng lương',
    'OT thường',
    'OT CN',
    'OT Lễ',
  ];

  const headerRowIdx = addTitleBlock(
    ws,
    `BẢNG CHẤM CÔNG VĂN PHÒNG THÁNG ${formatMonthVi(month)}`,
    `Công chuẩn tháng: ${standardDays} ngày | Xuất ngày: ${formatDateVi(new Date().toISOString())}`,
    headers.length,
    company,
  );

  const hRow = ws.getRow(headerRowIdx);
  hRow.height = 30;
  headers.forEach((h, i) => {
    const cell = hRow.getCell(i + 1);
    cell.value = h;
    styleHeaderCell(cell);
  });

  const attMap = new Map<string, OfficeAttendanceRow>();
  for (const r of attendanceRows) {
    attMap.set(`${r.employeeId}|${r.workDate}`, r);
  }

  const startDataRow = headerRowIdx + 1;
  const summaryStartCol = 4 + dayCount + 1;
  const colTotals = new Array<number>(11).fill(0);

  employees.forEach((emp, idx) => {
    const row = ws.getRow(startDataRow + idx);
    row.getCell(1).value = idx + 1;
    styleDataCell(row.getCell(1), { align: 'center' });
    row.getCell(2).value = emp.employeeCode;
    styleDataCell(row.getCell(2), { align: 'center', bold: true });
    row.getCell(3).value = emp.fullName;
    styleDataCell(row.getCell(3));
    row.getCell(4).value = emp.department;
    styleDataCell(row.getCell(4));

    let cntX = 0;
    let cntN = 0;
    let cntP = 0;
    let cntL = 0;
    let cntCD = 0;
    let cntKL = 0;
    let cntM = 0;
    let ot1 = 0;
    let ot2 = 0;
    let ot3 = 0;
    let paidDays = 0;

    dates.forEach((dateIso, dIdx) => {
      const rec = attMap.get(`${emp.id}|${dateIso}`);
      const code: OfficeAttendanceCode = rec?.code ?? null;
      const cell = row.getCell(5 + dIdx);
      cell.value = code ?? '';
      const isSunday = new Date(`${dateIso}T00:00:00Z`).getUTCDay() === 0;
      styleDataCell(cell, {
        align: 'center',
        fill: isSunday ? { type: 'pattern', pattern: 'solid', fgColor: { argb: NEUTRAL_BG } } : undefined,
        color: code === 'KL' ? MISMATCH_TEXT : code === 'P' || code === 'P/2' ? BRAND_GREEN_TEXT : TEXT_PRIMARY,
      });

      if (rec) {
        ot1 += rec.otNormal || 0;
        ot2 += rec.otWeekend || 0;
        ot3 += rec.otHoliday || 0;
      }
      switch (code) {
        case 'X':
          cntX += 1;
          paidDays += 1;
          break;
        case 'N':
          cntN += 1;
          paidDays += 0.5;
          break;
        case 'P':
          cntP += 1;
          paidDays += 1;
          break;
        case 'P/2':
          cntN += 1;
          cntP += 0.5;
          paidDays += 1;
          break;
        case 'L':
          cntL += 1;
          paidDays += 1;
          break;
        case 'CD':
          cntCD += 1;
          paidDays += 1;
          break;
        case 'KL':
          cntKL += 1;
          break;
        case 'M':
          cntM += 1;
          paidDays += 1;
          break;
      }
    });

    const summaryVals = [cntX, cntN, cntP, cntL, cntCD, cntKL, cntM, paidDays, ot1, ot2, ot3];
    summaryVals.forEach((v, sIdx) => {
      colTotals[sIdx] += v;
      const cell = row.getCell(summaryStartCol + sIdx);
      cell.value = v;
      styleDataCell(cell, { align: 'right', numFmt: QTY_FMT, bold: sIdx === 7 });
    });
  });

  const endDataRow = startDataRow + employees.length - 1;
  const totalRow = ws.getRow(endDataRow + 1);
  ws.mergeCells(totalRow.number, 1, totalRow.number, 4 + dayCount);
  totalRow.getCell(1).value = 'TỔNG CỘNG';
  styleTotalCell(totalRow.getCell(1), { align: 'right' });
  colTotals.forEach((sumVal, sIdx) => {
    setSumFormulaCell(totalRow, summaryStartCol + sIdx, startDataRow, endDataRow, QTY_FMT, sumVal);
  });

  ws.views = [{ state: 'frozen', xSplit: 4, ySplit: headerRowIdx }];
  const fixedWidths: Record<number, number> = { 1: 6, 2: 12, 3: 24, 4: 18 };
  for (let i = 0; i < dayCount; i++) fixedWidths[5 + i] = 4.6;
  autoFitColumns(ws, { startRow: headerRowIdx, fixedWidths, minWidth: 8 });

  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}

/** 2. SoPhepNam_YYYY.xlsx */
export async function exportAnnualLeaveExcel(params: {
  year: number;
  balances: AnnualLeaveBalance[];
  requests: LeaveRequest[];
  outputPath: string;
  company?: CompanyInfo;
}): Promise<string> {
  const { year, balances, requests, outputPath, company } = params;
  ensureParentDir(outputPath);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR Manager Community';

  // Sheet 1: Balances
  const ws1 = wb.addWorksheet('Quy phep nam');
  const h1 = [
    'STT',
    'Mã NV',
    'Họ tên',
    'Phòng ban',
    'Phép tồn năm trước',
    'Phép tiêu chuẩn',
    'Điều chỉnh (+/-)',
    'Tổng quỹ phép',
    'Đã dùng',
    'Còn lại',
    'Ghi chú điều chỉnh',
  ];
  const hr1 = addTitleBlock(
    ws1,
    `SỔ QUỸ PHÉP NĂM ${year}`,
    `Số phép đã dùng được tổng hợp trực tiếp từ bảng chấm công (P = 1, P/2 = 0.5).`,
    h1.length,
    company,
  );
  ws1.getRow(hr1).height = 30;
  h1.forEach((h, i) => {
    const c = ws1.getRow(hr1).getCell(i + 1);
    c.value = h;
    styleHeaderCell(c);
  });

  const start1 = hr1 + 1;
  const sums1 = [0, 0, 0, 0, 0, 0];
  balances.forEach((b, idx) => {
    const r = ws1.getRow(start1 + idx);
    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { align: 'center' });
    r.getCell(2).value = b.employeeCode ?? '';
    styleDataCell(r.getCell(2), { align: 'center', bold: true });
    r.getCell(3).value = b.employeeName ?? '';
    styleDataCell(r.getCell(3));
    r.getCell(4).value = b.department ?? '';
    styleDataCell(r.getCell(4));

    const nums = [
      b.carryOverDays,
      b.annualQuotaDays,
      b.adjustmentDays,
      b.totalQuota,
      b.usedDays,
      b.remainingDays,
    ];
    nums.forEach((v, i) => {
      sums1[i] += v;
      const cell = r.getCell(5 + i);
      cell.value = v;
      styleDataCell(cell, {
        align: 'right',
        numFmt: QTY_FMT,
        bold: i === 3 || i === 5,
        color: i === 5 && v < 0 ? MISMATCH_TEXT : TEXT_PRIMARY,
      });
    });

    r.getCell(11).value = b.adjustmentNote ?? '';
    styleDataCell(r.getCell(11));
  });

  const end1 = start1 + balances.length - 1;
  const tot1 = ws1.getRow(end1 + 1);
  ws1.mergeCells(tot1.number, 1, tot1.number, 4);
  tot1.getCell(1).value = 'TỔNG CỘNG';
  styleTotalCell(tot1.getCell(1), { align: 'right' });
  sums1.forEach((sumVal, i) => setSumFormulaCell(tot1, 5 + i, start1, end1, QTY_FMT, sumVal));
  styleTotalCell(tot1.getCell(11), { align: 'left' });
  ws1.views = [{ state: 'frozen', xSplit: 3, ySplit: hr1 }];
  autoFitColumns(ws1, { startRow: hr1 });

  // Sheet 2: Leave Requests
  const ws2 = wb.addWorksheet('Danh sach don nghi');
  const h2 = ['STT', 'Mã NV', 'Họ tên', 'Loại nghỉ', 'Từ ngày', 'Đến ngày', 'Buổi', 'Số ngày', 'Trạng thái', 'Lý do'];
  const hr2 = addTitleBlock(ws2, `DANH SÁCH ĐƠN NGHỈ PHÉP NĂM ${year}`, `Tổng số đơn: ${requests.length}`, h2.length, company);
  ws2.getRow(hr2).height = 28;
  h2.forEach((h, i) => {
    const c = ws2.getRow(hr2).getCell(i + 1);
    c.value = h;
    styleHeaderCell(c);
  });

  const start2 = hr2 + 1;
  let totalDaysSum = 0;
  requests.forEach((req, idx) => {
    totalDaysSum += req.totalDays;
    const r = ws2.getRow(start2 + idx);
    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { align: 'center' });
    r.getCell(2).value = req.employeeCode ?? '';
    styleDataCell(r.getCell(2), { align: 'center' });
    r.getCell(3).value = req.employeeName ?? '';
    styleDataCell(r.getCell(3));
    r.getCell(4).value = leaveTypeLabel(req.leaveType) + (req.leaveType === 'other_regime' ? (req.otherRegimePaid ? ' (Có lương)' : ' (KL)') : '');
    styleDataCell(r.getCell(4));
    r.getCell(5).value = formatDateVi(req.startDate);
    styleDataCell(r.getCell(5), { align: 'center' });
    r.getCell(6).value = formatDateVi(req.endDate);
    styleDataCell(r.getCell(6), { align: 'center' });
    r.getCell(7).value = leaveSessionLabel(req.session);
    styleDataCell(r.getCell(7), { align: 'center' });
    r.getCell(8).value = req.totalDays;
    styleDataCell(r.getCell(8), { align: 'right', numFmt: QTY_FMT });
    r.getCell(9).value = leaveStatusLabel(req.status);
    styleDataCell(r.getCell(9), { align: 'center' });
    r.getCell(10).value = req.reason;
    styleDataCell(r.getCell(10));
  });

  const end2 = start2 + requests.length - 1;
  const tot2 = ws2.getRow(end2 + 1);
  ws2.mergeCells(tot2.number, 1, tot2.number, 7);
  tot2.getCell(1).value = 'TỔNG SỐ NGÀY NGHỈ';
  styleTotalCell(tot2.getCell(1), { align: 'right' });
  setSumFormulaCell(tot2, 8, start2, end2, QTY_FMT, totalDaysSum);
  styleTotalCell(tot2.getCell(9));
  styleTotalCell(tot2.getCell(10));
  ws2.views = [{ state: 'frozen', xSplit: 0, ySplit: hr2 }];
  autoFitColumns(ws2, { startRow: hr2 });

  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}

/** 3. BangLuong_VanPhong_YYYY-MM.xlsx */
export async function exportOfficePayrollExcel(params: {
  month: string;
  rows: OfficePayrollRow[];
  standardDays: number;
  outputPath: string;
  company?: CompanyInfo;
}): Promise<string> {
  const { month, rows, standardDays, outputPath, company } = params;
  ensureParentDir(outputPath);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR Manager Community';
  const ws = wb.addWorksheet('Bang luong VP');

  const cols: Array<{ label: string; fmt?: string; sum?: boolean }> = [
    { label: 'STT' },
    { label: 'Mã NV' },
    { label: 'Họ tên' },
    { label: 'Phòng ban' },
    { label: 'Chức vụ' },
    { label: 'Công chuẩn', fmt: QTY_FMT },
    { label: 'Công làm', fmt: QTY_FMT, sum: true },
    { label: 'Phép năm', fmt: QTY_FMT, sum: true },
    { label: 'Lễ/CĐ', fmt: QTY_FMT, sum: true },
    { label: 'Công hưởng lương', fmt: QTY_FMT, sum: true },
    { label: 'Lương cơ bản', fmt: CURRENCY_FMT, sum: true },
    { label: 'Lương theo công', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tổng phụ cấp', fmt: CURRENCY_FMT, sum: true },
    { label: 'OT thường (h)', fmt: QTY_FMT, sum: true },
    { label: 'OT CN (h)', fmt: QTY_FMT, sum: true },
    { label: 'OT Lễ (h)', fmt: QTY_FMT, sum: true },
    { label: 'Tiền OT', fmt: CURRENCY_FMT, sum: true },
    { label: 'Thưởng KPI', fmt: CURRENCY_FMT, sum: true },
    { label: 'Thưởng khác', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tổng thu nhập (Gross)', fmt: CURRENCY_FMT, sum: true },
    { label: 'BHXH', fmt: CURRENCY_FMT, sum: true },
    { label: 'BHYT', fmt: CURRENCY_FMT, sum: true },
    { label: 'BHTN', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tổng BH', fmt: CURRENCY_FMT, sum: true },
    { label: 'Thuế TNCN', fmt: CURRENCY_FMT, sum: true },
    { label: 'Khấu trừ cố định', fmt: CURRENCY_FMT, sum: true },
    { label: 'Phạt đi muộn', fmt: CURRENCY_FMT, sum: true },
    { label: 'Khấu trừ khác', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tạm ứng', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tổng khấu trừ', fmt: CURRENCY_FMT, sum: true },
    { label: 'Thực lĩnh', fmt: CURRENCY_FMT, sum: true },
    { label: 'STK ngân hàng' },
    { label: 'Ngân hàng' },
    { label: 'Ghi chú' },
  ];

  const hr = addTitleBlock(
    ws,
    `BẢNG LƯƠNG VĂN PHÒNG THÁNG ${formatMonthVi(month)}`,
    `Công chuẩn: ${standardDays} ngày | Quân số: ${rows.length} nhân sự | Đơn vị: VND`,
    cols.length,
    company,
  );
  ws.getRow(hr).height = 34;
  cols.forEach((c, i) => {
    const cell = ws.getRow(hr).getCell(i + 1);
    cell.value = c.label;
    styleHeaderCell(cell);
  });

  const startRow = hr + 1;
  const sums = new Array<number>(cols.length).fill(0);

  rows.forEach((item, idx) => {
    const { employee: e, input, result: res } = item;
    const values: Array<string | number> = [
      idx + 1,
      e.employeeCode,
      e.fullName,
      e.department,
      e.position,
      res.standardDays,
      res.workDays,
      res.leaveDays,
      res.holidayDays,
      res.paidDays,
      e.baseSalary,
      res.basePay,
      res.totalAllowances,
      res.otNormal,
      res.otWeekend,
      res.otHoliday,
      res.otPay,
      res.kpiBonus,
      res.otherBonus,
      res.grossPay,
      res.bhxh,
      res.bhyt,
      res.bhtn,
      res.totalInsurance,
      res.personalIncomeTax,
      res.fixedDeduction,
      res.lateFine,
      res.otherDeduction,
      res.totalAdvance,
      res.totalDeductions,
      res.netPay,
      e.bankAccount,
      e.bankName,
      input.note,
    ];
    const r = ws.getRow(startRow + idx);
    values.forEach((v, i) => {
      const cell = r.getCell(i + 1);
      cell.value = v;
      const colMeta = cols[i];
      if (typeof v === 'number' && colMeta.sum) {
        sums[i] += v;
      }
      const isHighlight = i === 19 || i === 30;
      styleDataCell(cell, {
        align: i === 0 || i === 1 ? 'center' : typeof v === 'number' ? 'right' : 'left',
        numFmt: colMeta.fmt,
        bold: isHighlight || i === 1,
        color: i === 30 ? BRAND_GREEN : TEXT_PRIMARY,
      });
    });
  });

  const endRow = startRow + rows.length - 1;
  const totRow = ws.getRow(endRow + 1);
  ws.mergeCells(totRow.number, 1, totRow.number, 5);
  totRow.getCell(1).value = 'TỔNG CỘNG';
  styleTotalCell(totRow.getCell(1), { align: 'right' });
  cols.forEach((c, i) => {
    if (i < 5) return;
    if (c.sum) {
      setSumFormulaCell(totRow, i + 1, startRow, endRow, c.fmt ?? CURRENCY_FMT, sums[i]);
    } else {
      styleTotalCell(totRow.getCell(i + 1), { align: 'center' });
    }
  });

  ws.views = [{ state: 'frozen', xSplit: 3, ySplit: hr }];
  autoFitColumns(ws, { startRow: hr, minWidth: 10 });

  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}

/** 4. BangCong_DuAn_<MaDA>_YYYY-MM.xlsx */
export async function exportProjectAttendanceExcel(params: {
  project: Project;
  month: string;
  mode: OutsourcedAttendanceMode;
  workers: OutsourcedWorker[];
  assignments: WorkerProjectAssignment[];
  dailyRows?: OutsourcedDailyRow[];
  summaryRows?: OutsourcedSummaryRow[];
  outputPath: string;
  company?: CompanyInfo;
}): Promise<string> {
  const { project, month, mode, workers, assignments, dailyRows = [], summaryRows = [], outputPath, company } = params;
  ensureParentDir(outputPath);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR Manager Community';
  const ws = wb.addWorksheet('Bang cong DA');

  const assignmentByWorker = new Map<number, WorkerProjectAssignment>();
  for (const a of assignments) {
    assignmentByWorker.set(a.workerId, a);
  }
  const workerMap = new Map<number, OutsourcedWorker>();
  for (const w of workers) {
    workerMap.set(w.id, w);
  }

  if (mode === 'summary') {
    const headers = [
      'STT',
      'Mã NV',
      'Mã thẻ NM',
      'Họ tên',
      'Công/Giờ ngày',
      'Công/Giờ đêm',
      'Số ca đêm',
      'Số ngày đi làm',
      'OT thường',
      'OT Đêm/CN',
      'OT Lễ',
      'Ghi chú',
    ];
    const hr = addTitleBlock(
      ws,
      `BẢNG CHẤM CÔNG DỰ ÁN ${project.name} (${project.code}) — THÁNG ${formatMonthVi(month)}`,
      `Chế độ: Tổng hợp kỳ | Số công nhân: ${summaryRows.length}`,
      headers.length,
      company,
    );
    ws.getRow(hr).height = 30;
    headers.forEach((h, i) => {
      const c = ws.getRow(hr).getCell(i + 1);
      c.value = h;
      styleHeaderCell(c);
    });

    const startRow = hr + 1;
    const sums = new Array<number>(7).fill(0);

    summaryRows.forEach((s, idx) => {
      const w = workerMap.get(s.workerId);
      const a = assignmentByWorker.get(s.workerId);
      const r = ws.getRow(startRow + idx);
      r.getCell(1).value = idx + 1;
      styleDataCell(r.getCell(1), { align: 'center' });
      r.getCell(2).value = s.workerCode ?? w?.workerCode ?? '';
      styleDataCell(r.getCell(2), { align: 'center' });
      r.getCell(3).value = s.factoryCardCode ?? a?.factoryCardCode ?? '';
      styleDataCell(r.getCell(3), { align: 'center', bold: true });
      r.getCell(4).value = s.workerName ?? w?.fullName ?? '';
      styleDataCell(r.getCell(4));

      const nums = [
        s.dayQty,
        s.nightQty,
        s.nightShiftCount ?? 0,
        s.workDaysCount ?? 0,
        s.otNormal,
        s.otWeekend,
        s.otHoliday,
      ];
      nums.forEach((v, i) => {
        sums[i] += v;
        const cell = r.getCell(5 + i);
        cell.value = v;
        styleDataCell(cell, { align: 'right', numFmt: QTY_FMT });
      });
      r.getCell(12).value = s.note;
      styleDataCell(r.getCell(12));
    });

    const endRow = startRow + summaryRows.length - 1;
    const tot = ws.getRow(endRow + 1);
    ws.mergeCells(tot.number, 1, tot.number, 4);
    tot.getCell(1).value = 'TỔNG CỘNG';
    styleTotalCell(tot.getCell(1), { align: 'right' });
    sums.forEach((v, i) => setSumFormulaCell(tot, 5 + i, startRow, endRow, QTY_FMT, v));
    styleTotalCell(tot.getCell(12));

    ws.views = [{ state: 'frozen', xSplit: 4, ySplit: hr }];
    autoFitColumns(ws, { startRow: hr });
  } else {
    const dates = listMonthDates(month);
    const dayCount = dates.length || 31;
    const headers = [
      'STT',
      'Mã NV',
      'Mã thẻ NM',
      'Họ tên',
      ...dates.map((d) => String(Number(d.slice(8, 10)))),
      'Tổng ngày',
      'Tổng đêm',
      'Số ca đêm',
      'Số ngày làm',
      'OT thường',
      'OT Đêm/CN',
      'OT Lễ',
    ];
    const hr = addTitleBlock(
      ws,
      `BẢNG CHẤM CÔNG DỰ ÁN ${project.name} (${project.code}) — THÁNG ${formatMonthVi(month)}`,
      `Chế độ: Theo ngày | Số công nhân: ${workers.length}`,
      headers.length,
      company,
    );
    ws.getRow(hr).height = 30;
    headers.forEach((h, i) => {
      const c = ws.getRow(hr).getCell(i + 1);
      c.value = h;
      styleHeaderCell(c);
    });

    const dailyMap = new Map<string, OutsourcedDailyRow>();
    for (const d of dailyRows) {
      dailyMap.set(`${d.workerId}|${d.workDate}`, d);
    }

    const calcMode = project.rateConfig?.calcMode ?? 'hourly';
    const startRow = hr + 1;
    const sumColStart = 5 + dayCount;
    const sums = new Array<number>(7).fill(0);

    workers.forEach((w, idx) => {
      const a = assignmentByWorker.get(w.id);
      const r = ws.getRow(startRow + idx);
      r.getCell(1).value = idx + 1;
      styleDataCell(r.getCell(1), { align: 'center' });
      r.getCell(2).value = w.workerCode;
      styleDataCell(r.getCell(2), { align: 'center' });
      r.getCell(3).value = a?.factoryCardCode ?? '';
      styleDataCell(r.getCell(3), { align: 'center', bold: true });
      r.getCell(4).value = w.fullName;
      styleDataCell(r.getCell(4));

      let sumDay = 0;
      let sumNight = 0;
      let nightShifts = 0;
      let workDays = 0;
      let ot1 = 0;
      let ot2 = 0;
      let ot3 = 0;

      dates.forEach((dateIso, dIdx) => {
        const rec = dailyMap.get(`${w.id}|${dateIso}`);
        const cell = r.getCell(5 + dIdx);
        let label = '';
        if (rec) {
          if (rec.shiftType === 'day') label = rec.dayQty > 0 ? `D:${rec.dayQty}` : 'D';
          else if (rec.shiftType === 'night') label = rec.nightQty > 0 ? `N:${rec.nightQty}` : 'N';
          else if (rec.shiftType === 'off') label = 'OFF';
          const dayQty = Number(rec.dayQty) || 0;
          const nightQty = Number(rec.nightQty) || 0;
          sumDay += dayQty;
          sumNight += nightQty;
          ot1 += Number(rec.otNormal) || 0;
          ot2 += Number(rec.otWeekend) || 0;
          ot3 += Number(rec.otHoliday) || 0;

          if (rec.shiftType !== 'off') {
            if (calcMode === 'shift') {
              workDays += dayQty + nightQty;
              nightShifts += nightQty;
            } else {
              if (dayQty > 0 || nightQty > 0) workDays += 1;
              if (rec.shiftType === 'night' && nightQty > 0) nightShifts += 1;
            }
          }
        }
        cell.value = label;
        styleDataCell(cell, { align: 'center' });
      });

      const vals = [sumDay, sumNight, nightShifts, workDays, ot1, ot2, ot3];
      vals.forEach((v, i) => {
        sums[i] += v;
        const c = r.getCell(sumColStart + i);
        c.value = v;
        styleDataCell(c, { align: 'right', numFmt: QTY_FMT });
      });
    });

    const endRow = startRow + workers.length - 1;
    const tot = ws.getRow(endRow + 1);
    ws.mergeCells(tot.number, 1, tot.number, 4 + dayCount);
    tot.getCell(1).value = 'TỔNG CỘNG';
    styleTotalCell(tot.getCell(1), { align: 'right' });
    sums.forEach((v, i) => setSumFormulaCell(tot, sumColStart + i, startRow, endRow, QTY_FMT, v));

    ws.views = [{ state: 'frozen', xSplit: 4, ySplit: hr }];
    const fixedWidths: Record<number, number> = { 1: 6, 2: 12, 3: 14, 4: 24 };
    for (let i = 0; i < dayCount; i++) fixedWidths[5 + i] = 6.2;
    autoFitColumns(ws, { startRow: hr, fixedWidths });
  }

  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}

/** 5. DoiChieuCong_<MaDA>_YYYY-MM.xlsx */
export async function exportReconciliationExcel(params: {
  project: Project;
  month: string;
  rows: PartnerReconciliationRow[];
  outputPath: string;
  company?: CompanyInfo;
}): Promise<string> {
  const { project, month, rows, outputPath, company } = params;
  ensureParentDir(outputPath);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR Manager Community';
  const ws = wb.addWorksheet('Doi chieu cong');

  const totalCols = 27;
  const groupRowIdx = addTitleBlock(
    ws,
    `BIÊN BẢN ĐỐI CHIẾU CÔNG ĐỐI TÁC — ${project.name} (${project.code})`,
    `Kỳ lương: ${formatMonthVi(month)} | Tổng số dòng: ${rows.length} | Dòng lệch tô cam nhạt`,
    totalCols,
    company,
  );
  const headerRowIdx = groupRowIdx + 1;

  // Group headers row
  const gRow = ws.getRow(groupRowIdx);
  gRow.height = 24;
  const groups: Array<[number, number, string, ExcelJS.Fill]> = [
    [1, 4, 'THÔNG TIN CÔNG NHÂN', HEADER_FILL],
    [5, 9, 'CÔNG NỘI BỘ', SUBHEADER_FILL],
    [10, 14, 'ĐỐI TÁC', HEADER_FILL],
    [15, 19, 'CHÊNH LỆCH (ĐỐI TÁC - NỘI BỘ)', { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE85D1A' } }],
    [20, 24, 'SỐ CHỐT CUỐI CÙNG', SUBHEADER_FILL],
    [25, 27, 'KẾT QUẢ & GHI CHÚ', HEADER_FILL],
  ];
  for (const [s, e, label, fill] of groups) {
    ws.mergeCells(groupRowIdx, s, groupRowIdx, e);
    const cell = gRow.getCell(s);
    cell.value = label;
    styleHeaderCell(cell, fill);
  }

  const metricLabels = ['Ngày', 'Đêm', 'OT1', 'OT2', 'OT3'];
  const subHeaders = [
    'STT',
    'Mã thẻ NM',
    'Mã NV',
    'Họ tên',
    ...metricLabels,
    ...metricLabels,
    ...metricLabels,
    ...metricLabels,
    'Trạng thái',
    'Hướng xử lý',
    'Ghi chú',
  ];
  const hRow = ws.getRow(headerRowIdx);
  hRow.height = 26;
  subHeaders.forEach((label, i) => {
    const cell = hRow.getCell(i + 1);
    cell.value = label;
    styleHeaderCell(cell);
  });

  const startDataRow = headerRowIdx + 1;
  const colSums = new Array<number>(20).fill(0);

  rows.forEach((row, idx) => {
    const r = ws.getRow(startDataRow + idx);
    const isMismatch = row.matchStatus === 'mismatch';
    const rowFill: ExcelJS.Fill | undefined = isMismatch
      ? MISMATCH_FILL
      : row.matchStatus === 'only_vb'
        ? { type: 'pattern', pattern: 'solid', fgColor: { argb: WARN_BG } }
        : row.matchStatus === 'only_partner'
          ? { type: 'pattern', pattern: 'solid', fgColor: { argb: NEUTRAL_BG } }
          : undefined;
    const rowColor = isMismatch
      ? MISMATCH_TEXT
      : row.matchStatus === 'only_vb'
        ? WARN_TEXT
        : row.matchStatus === 'only_partner'
          ? NEUTRAL_TEXT
          : TEXT_PRIMARY;

    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { align: 'center', fill: rowFill, color: rowColor });
    r.getCell(2).value = row.factoryCardCode;
    styleDataCell(r.getCell(2), { align: 'center', bold: true, fill: rowFill, color: rowColor });
    r.getCell(3).value = row.workerCode ?? '';
    styleDataCell(r.getCell(3), { align: 'center', fill: rowFill, color: rowColor });
    r.getCell(4).value = row.partnerName;
    styleDataCell(r.getCell(4), { fill: rowFill, color: rowColor });

    const metrics = [
      row.vbDayQty, row.vbNightQty, row.vbOtNormal, row.vbOtWeekend, row.vbOtHoliday,
      row.partnerDayQty, row.partnerNightQty, row.partnerOtNormal, row.partnerOtWeekend, row.partnerOtHoliday,
      row.partnerDayQty - row.vbDayQty,
      row.partnerNightQty - row.vbNightQty,
      row.partnerOtNormal - row.vbOtNormal,
      row.partnerOtWeekend - row.vbOtWeekend,
      row.partnerOtHoliday - row.vbOtHoliday,
      row.finalDayQty, row.finalNightQty, row.finalOtNormal, row.finalOtWeekend, row.finalOtHoliday,
    ];

    metrics.forEach((v, mIdx) => {
      colSums[mIdx] += v;
      const cell = r.getCell(5 + mIdx);
      cell.value = v;
      const isDiffCol = mIdx >= 10 && mIdx <= 14;
      styleDataCell(cell, {
        align: 'right',
        numFmt: QTY_FMT,
        fill: rowFill,
        color: isDiffCol && Math.abs(v) > 1e-6 ? MISMATCH_TEXT : rowColor,
        bold: isDiffCol && Math.abs(v) > 1e-6,
      });
    });

    r.getCell(25).value = matchStatusLabel(row.matchStatus);
    styleDataCell(r.getCell(25), {
      align: 'center',
      bold: true,
      fill: row.matchStatus === 'matched' ? TOTAL_FILL : rowFill,
      color: row.matchStatus === 'matched' ? BRAND_GREEN_TEXT : rowColor,
    });
    r.getCell(26).value = resolutionLabel(row.resolution);
    styleDataCell(r.getCell(26), { align: 'center', fill: rowFill, color: rowColor });
    r.getCell(27).value = row.note;
    styleDataCell(r.getCell(27), { fill: rowFill, color: rowColor });
  });

  const endDataRow = startDataRow + rows.length - 1;
  const totRow = ws.getRow(endDataRow + 1);
  ws.mergeCells(totRow.number, 1, totRow.number, 4);
  totRow.getCell(1).value = 'TỔNG CỘNG';
  styleTotalCell(totRow.getCell(1), { align: 'right' });
  colSums.forEach((v, i) => setSumFormulaCell(totRow, 5 + i, startDataRow, endDataRow, QTY_FMT, v));
  styleTotalCell(totRow.getCell(25));
  styleTotalCell(totRow.getCell(26));
  styleTotalCell(totRow.getCell(27));

  ws.views = [{ state: 'frozen', xSplit: 4, ySplit: headerRowIdx }];
  autoFitColumns(ws, { startRow: headerRowIdx, minWidth: 9 });

  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}

/** 6. SoTamUng_YYYY-MM.xlsx */
export async function exportAdvancesExcel(params: {
  month: string;
  advances: SalaryAdvance[];
  outputPath: string;
  company?: CompanyInfo;
}): Promise<string> {
  const { month, advances, outputPath, company } = params;
  ensureParentDir(outputPath);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR Manager Community';

  // Sheet 1: Detail
  const ws1 = wb.addWorksheet('Chi tiet tam ung');
  const h1 = ['STT', 'Ngày ứng', 'Kỳ lương trừ', 'Khối', 'Dự án', 'Mã NV', 'Họ tên', 'Số tiền', 'Hình thức', 'Trạng thái', 'Ghi chú'];
  const hr1 = addTitleBlock(
    ws1,
    `SỔ TẠM ỨNG LƯƠNG THÁNG ${formatMonthVi(month)}`,
    `Tổng số phiếu: ${advances.length} | Đơn vị: VND`,
    h1.length,
    company,
  );
  ws1.getRow(hr1).height = 28;
  h1.forEach((h, i) => {
    const c = ws1.getRow(hr1).getCell(i + 1);
    c.value = h;
    styleHeaderCell(c);
  });

  const start1 = hr1 + 1;
  let totalAmount = 0;
  advances.forEach((a, idx) => {
    totalAmount += a.amount;
    const r = ws1.getRow(start1 + idx);
    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { align: 'center' });
    r.getCell(2).value = formatDateVi(a.advanceDate);
    styleDataCell(r.getCell(2), { align: 'center' });
    r.getCell(3).value = formatMonthVi(a.periodMonth);
    styleDataCell(r.getCell(3), { align: 'center' });
    r.getCell(4).value = a.scope === 'office' ? 'Văn phòng' : 'Cung ứng';
    styleDataCell(r.getCell(4), { align: 'center' });
    r.getCell(5).value = a.projectName ?? '';
    styleDataCell(r.getCell(5));
    r.getCell(6).value = a.personCode ?? '';
    styleDataCell(r.getCell(6), { align: 'center', bold: true });
    r.getCell(7).value = a.personName ?? '';
    styleDataCell(r.getCell(7));
    r.getCell(8).value = a.amount;
    styleDataCell(r.getCell(8), { align: 'right', numFmt: CURRENCY_FMT, bold: true });
    r.getCell(9).value = a.method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản';
    styleDataCell(r.getCell(9), { align: 'center' });
    r.getCell(10).value = a.status === 'paid' ? 'Đã chi' : 'Đã hủy';
    styleDataCell(r.getCell(10), {
      align: 'center',
      color: a.status === 'paid' ? BRAND_GREEN_TEXT : NEUTRAL_TEXT,
    });
    r.getCell(11).value = a.note;
    styleDataCell(r.getCell(11));
  });

  const end1 = start1 + advances.length - 1;
  const tot1 = ws1.getRow(end1 + 1);
  ws1.mergeCells(tot1.number, 1, tot1.number, 7);
  tot1.getCell(1).value = 'TỔNG CỘNG (GỒM CẢ PHIẾU HỦY NẾU CÓ)';
  styleTotalCell(tot1.getCell(1), { align: 'right' });
  setSumFormulaCell(tot1, 8, start1, end1, CURRENCY_FMT, totalAmount);
  styleTotalCell(tot1.getCell(9));
  styleTotalCell(tot1.getCell(10));
  styleTotalCell(tot1.getCell(11));
  ws1.views = [{ state: 'frozen', xSplit: 0, ySplit: hr1 }];
  autoFitColumns(ws1, { startRow: hr1 });

  // Sheet 2: Summary per person (paid only)
  const ws2 = wb.addWorksheet('Tong hop tam ung');
  const h2 = ['STT', 'Khối', 'Dự án', 'Mã NV', 'Họ tên', 'Số phiếu đã chi', 'Tổng tiền đã chi'];
  const hr2 = addTitleBlock(
    ws2,
    `TỔNG HỢP TẠM ỨNG ĐÃ CHI THÁNG ${formatMonthVi(month)}`,
    'Chỉ tính các phiếu ở trạng thái Đã chi.',
    h2.length,
    company,
  );
  ws2.getRow(hr2).height = 28;
  h2.forEach((h, i) => {
    const c = ws2.getRow(hr2).getCell(i + 1);
    c.value = h;
    styleHeaderCell(c);
  });

  const grouped = new Map<
    string,
    { scope: string; projectName: string; code: string; name: string; count: number; total: number }
  >();
  for (const a of advances) {
    if (a.status !== 'paid') continue;
    const key = `${a.scope}|${a.projectId ?? 0}|${a.employeeId ?? a.workerId ?? a.personCode ?? ''}`;
    const existing = grouped.get(key) ?? {
      scope: a.scope === 'office' ? 'Văn phòng' : 'Cung ứng',
      projectName: a.projectName ?? '',
      code: a.personCode ?? '',
      name: a.personName ?? '',
      count: 0,
      total: 0,
    };
    existing.count += 1;
    existing.total += a.amount;
    grouped.set(key, existing);
  }

  const start2 = hr2 + 1;
  const items = Array.from(grouped.values());
  let sumCount = 0;
  let sumPaid = 0;
  items.forEach((g, idx) => {
    sumCount += g.count;
    sumPaid += g.total;
    const r = ws2.getRow(start2 + idx);
    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { align: 'center' });
    r.getCell(2).value = g.scope;
    styleDataCell(r.getCell(2), { align: 'center' });
    r.getCell(3).value = g.projectName;
    styleDataCell(r.getCell(3));
    r.getCell(4).value = g.code;
    styleDataCell(r.getCell(4), { align: 'center', bold: true });
    r.getCell(5).value = g.name;
    styleDataCell(r.getCell(5));
    r.getCell(6).value = g.count;
    styleDataCell(r.getCell(6), { align: 'right', numFmt: QTY_FMT });
    r.getCell(7).value = g.total;
    styleDataCell(r.getCell(7), { align: 'right', numFmt: CURRENCY_FMT, bold: true });
  });

  const end2 = start2 + items.length - 1;
  const tot2 = ws2.getRow(end2 + 1);
  ws2.mergeCells(tot2.number, 1, tot2.number, 5);
  tot2.getCell(1).value = 'TỔNG CỘNG';
  styleTotalCell(tot2.getCell(1), { align: 'right' });
  setSumFormulaCell(tot2, 6, start2, end2, QTY_FMT, sumCount);
  setSumFormulaCell(tot2, 7, start2, end2, CURRENCY_FMT, sumPaid);
  ws2.views = [{ state: 'frozen', xSplit: 0, ySplit: hr2 }];
  autoFitColumns(ws2, { startRow: hr2 });

  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}

/** 7. BangLuong_DuAn_<MaDA>_YYYY-MM.xlsx (2 sheets: detail + cost summary) */
export async function exportProjectPayrollExcel(params: {
  project: Project;
  month: string;
  rows: OutsourcedPayrollRow[];
  summary: ProjectCostSummary;
  extraCosts: ProjectExtraCost[];
  outputPath: string;
  company?: CompanyInfo;
}): Promise<string> {
  const { project, month, rows, summary, extraCosts, outputPath, company } = params;
  ensureParentDir(outputPath);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR Manager Community';

  // Sheet 1: Bang luong chi tiet
  const ws1 = wb.addWorksheet('Bang luong chi tiet');
  const cols: Array<{ label: string; fmt?: string; sum?: boolean }> = [
    { label: 'STT' },
    { label: 'Mã NV' },
    { label: 'Mã thẻ NM' },
    { label: 'Họ tên' },
    { label: 'Chế độ' },
    { label: 'Công/Giờ ngày', fmt: QTY_FMT, sum: true },
    { label: 'Công/Giờ đêm', fmt: QTY_FMT, sum: true },
    { label: 'Số ca đêm', fmt: QTY_FMT, sum: true },
    { label: 'Số ngày làm', fmt: QTY_FMT, sum: true },
    { label: 'OT 150%', fmt: QTY_FMT, sum: true },
    { label: 'OT 200%', fmt: QTY_FMT, sum: true },
    { label: 'OT 300%', fmt: QTY_FMT, sum: true },
    { label: 'Đơn giá ngày', fmt: CURRENCY_FMT },
    { label: 'Đơn giá đêm', fmt: CURRENCY_FMT },
    { label: 'Tiền công ngày', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tiền công đêm', fmt: CURRENCY_FMT, sum: true },
    { label: 'PC ca đêm thêm', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tiền OT', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tổng phụ cấp', fmt: CURRENCY_FMT, sum: true },
    { label: 'Thưởng khác', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tổng thu nhập (Gross)', fmt: CURRENCY_FMT, sum: true },
    { label: 'Khấu trừ mặc định', fmt: CURRENCY_FMT, sum: true },
    { label: 'Khấu trừ khác', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tạm ứng', fmt: CURRENCY_FMT, sum: true },
    { label: 'Tổng khấu trừ', fmt: CURRENCY_FMT, sum: true },
    { label: 'Thực lĩnh', fmt: CURRENCY_FMT, sum: true },
    { label: 'STK ngân hàng' },
    { label: 'Ngân hàng' },
    { label: 'Nguồn công' },
    { label: 'Ghi chú' },
  ];

  const hr1 = addTitleBlock(
    ws1,
    `BẢNG LƯƠNG LAO ĐỘNG CUNG ỨNG — ${project.name} (${project.code})`,
    `Kỳ lương: ${formatMonthVi(month)} | Quân số: ${rows.length} công nhân | Đơn vị: VND`,
    cols.length,
    company,
  );
  ws1.getRow(hr1).height = 34;
  cols.forEach((c, i) => {
    const cell = ws1.getRow(hr1).getCell(i + 1);
    cell.value = c.label;
    styleHeaderCell(cell);
  });

  const start1 = hr1 + 1;
  const sums = new Array<number>(cols.length).fill(0);
  rows.forEach((item, idx) => {
    const { worker, assignment, input, result: res, source } = item;
    const vals: Array<string | number> = [
      idx + 1,
      worker.workerCode,
      assignment.factoryCardCode,
      worker.fullName,
      res.calcMode === 'shift' ? 'Theo ca' : 'Theo giờ',
      res.dayQty,
      res.nightQty,
      res.nightShiftCount,
      res.workDaysCount,
      res.otNormal,
      res.otWeekend,
      res.otHoliday,
      res.dayUnitRate,
      res.nightUnitRate,
      res.dayPay,
      res.nightPay,
      res.nightExtraPay,
      res.totalOtPay,
      res.totalAllowances,
      res.otherBonus,
      res.grossPay,
      res.defaultDeduction,
      res.otherDeduction,
      res.totalAdvance,
      res.totalDeductions,
      res.netPay,
      worker.bankAccount,
      worker.bankName,
      source === 'reconciliation' ? 'Đối chiếu' : 'Nội bộ',
      input.note,
    ];
    const r = ws1.getRow(start1 + idx);
    vals.forEach((v, i) => {
      const cell = r.getCell(i + 1);
      cell.value = v;
      const meta = cols[i];
      if (typeof v === 'number' && meta.sum) {
        sums[i] += v;
      }
      styleDataCell(cell, {
        align: i <= 2 || i === 4 || i === 28 ? 'center' : typeof v === 'number' ? 'right' : 'left',
        numFmt: meta.fmt,
        bold: i === 2 || i === 20 || i === 25,
        color: i === 25 ? BRAND_GREEN : TEXT_PRIMARY,
      });
    });
  });

  const end1 = start1 + rows.length - 1;
  const tot1 = ws1.getRow(end1 + 1);
  ws1.mergeCells(tot1.number, 1, tot1.number, 5);
  tot1.getCell(1).value = 'TỔNG CỘNG';
  styleTotalCell(tot1.getCell(1), { align: 'right' });
  cols.forEach((c, i) => {
    if (i < 5) return;
    if (c.sum) {
      setSumFormulaCell(tot1, i + 1, start1, end1, c.fmt ?? CURRENCY_FMT, sums[i]);
    } else {
      styleTotalCell(tot1.getCell(i + 1));
    }
  });
  ws1.views = [{ state: 'frozen', xSplit: 4, ySplit: hr1 }];
  autoFitColumns(ws1, { startRow: hr1, minWidth: 10 });

  // Sheet 2: Tong hop chi phi DA
  const ws2 = wb.addWorksheet('Tong hop chi phi DA');
  const hr2 = addTitleBlock(
    ws2,
    `TỔNG HỢP CHI PHÍ DỰ ÁN — ${project.name} (${project.code})`,
    `Kỳ lương: ${formatMonthVi(month)} | Đơn vị: VND`,
    4,
    company,
  );

  // Payroll summary table
  const kpiHeaders = ['Chỉ tiêu', 'Giá trị', 'Đơn vị / Ghi chú', ''];
  ws2.mergeCells(hr2, 3, hr2, 4);
  kpiHeaders.forEach((h, i) => {
    if (i === 3) return;
    const c = ws2.getRow(hr2).getCell(i + 1);
    c.value = h;
    styleHeaderCell(c);
  });

  const summaryItems: Array<[string, number, string, string]> = [
    ['Tổng quân số tính lương', summary.workerCount, QTY_FMT, 'người'],
    ['Tổng công/giờ ngày', summary.totalDayQty, QTY_FMT, 'ca / giờ'],
    ['Tổng công/giờ đêm', summary.totalNightQty, QTY_FMT, 'ca / giờ'],
    ['Tổng giờ tăng ca (OT)', summary.totalOtHours, QTY_FMT, 'giờ'],
    ['Tổng quỹ lương gộp (Gross)', summary.totalWorkerGross, CURRENCY_FMT, 'VND'],
    ['Tổng phụ cấp', summary.totalAllowances, CURRENCY_FMT, 'VND'],
    ['Tổng thưởng khác', summary.totalOtherBonus, CURRENCY_FMT, 'VND'],
    ['Tổng tạm ứng đã chi', summary.totalAdvance, CURRENCY_FMT, 'VND'],
    ['Tổng thực lĩnh còn phải chi', summary.totalNetPay, CURRENCY_FMT, 'VND'],
  ];

  let curRow = hr2 + 1;
  summaryItems.forEach(([label, val, fmt, unit]) => {
    const r = ws2.getRow(curRow);
    ws2.mergeCells(curRow, 3, curRow, 4);
    r.getCell(1).value = label;
    styleDataCell(r.getCell(1), { bold: label.includes('Gross') || label.includes('thực lĩnh') });
    r.getCell(2).value = val;
    styleDataCell(r.getCell(2), { align: 'right', numFmt: fmt, bold: label.includes('Gross') || label.includes('thực lĩnh') });
    r.getCell(3).value = unit;
    styleDataCell(r.getCell(3), { align: 'center', color: TEXT_MUTED });
    curRow += 1;
  });
  const grossSummaryRow = hr2 + 5; // row containing totalWorkerGross

  curRow += 1;
  // Extra costs table
  ws2.mergeCells(curRow, 1, curRow, 4);
  const ecTitle = ws2.getRow(curRow).getCell(1);
  ecTitle.value = 'CHI PHÍ PHÁT SINH DỰ ÁN';
  styleHeaderCell(ecTitle, SUBHEADER_FILL);
  curRow += 1;

  ['STT', 'Hạng mục chi phí', 'Diễn giải', 'Số tiền (VND)'].forEach((h, i) => {
    const c = ws2.getRow(curRow).getCell(i + 1);
    c.value = h;
    styleHeaderCell(c);
  });
  curRow += 1;

  const ecStart = curRow;
  let ecSum = 0;
  extraCosts.forEach((ec, idx) => {
    ecSum += ec.amount;
    const r = ws2.getRow(curRow);
    r.getCell(1).value = idx + 1;
    styleDataCell(r.getCell(1), { align: 'center' });
    r.getCell(2).value = ec.category;
    styleDataCell(r.getCell(2));
    r.getCell(3).value = ec.description;
    styleDataCell(r.getCell(3));
    r.getCell(4).value = ec.amount;
    styleDataCell(r.getCell(4), { align: 'right', numFmt: CURRENCY_FMT });
    curRow += 1;
  });
  const ecEnd = curRow - 1;
  const ecTotalRow = ws2.getRow(curRow);
  ws2.mergeCells(curRow, 1, curRow, 3);
  ecTotalRow.getCell(1).value = 'TỔNG CHI PHÍ PHÁT SINH';
  styleTotalCell(ecTotalRow.getCell(1), { align: 'right' });
  setSumFormulaCell(ecTotalRow, 4, ecStart, ecEnd, CURRENCY_FMT, ecSum);
  const ecTotalRowNum = curRow;
  curRow += 2;

  // Grand total project cost
  ws2.mergeCells(curRow, 1, curRow, 3);
  ws2.getRow(curRow).getCell(1).value = 'TỔNG CHI PHÍ DỰ ÁN (LƯƠNG GỘP + PHÁT SINH)';
  styleTotalCell(ws2.getRow(curRow).getCell(1), { align: 'right' });
  const totalCostCell = ws2.getRow(curRow).getCell(4);
  totalCostCell.value = {
    formula: `B${grossSummaryRow}+D${ecTotalRowNum}`,
    result: summary.totalProjectCost,
  };
  styleTotalCell(totalCostCell, { align: 'right', numFmt: CURRENCY_FMT });
  const totalCostRowNum = curRow;

  if (summary.hasPartnerRates) {
    curRow += 2;
    ws2.mergeCells(curRow, 1, curRow, 4);
    const revTitle = ws2.getRow(curRow).getCell(1);
    revTitle.value = 'ĐỐI CHIẾU DOANH THU & LỢI NHUẬN ƯỚC TÍNH';
    styleHeaderCell(revTitle, HEADER_FILL);
    curRow += 1;

    ws2.mergeCells(curRow, 1, curRow, 3);
    ws2.getRow(curRow).getCell(1).value = 'Doanh thu dự kiến (theo đơn giá thu đối tác)';
    styleDataCell(ws2.getRow(curRow).getCell(1), { bold: true });
    ws2.getRow(curRow).getCell(4).value = summary.revenue;
    styleDataCell(ws2.getRow(curRow).getCell(4), { align: 'right', numFmt: CURRENCY_FMT, bold: true });
    const revRowNum = curRow;
    curRow += 1;

    ws2.mergeCells(curRow, 1, curRow, 3);
    ws2.getRow(curRow).getCell(1).value = 'Lợi nhuận gộp ước tính (Doanh thu - Tổng chi phí DA)';
    styleDataCell(ws2.getRow(curRow).getCell(1), { bold: true, color: summary.profit >= 0 ? BRAND_GREEN_TEXT : MISMATCH_TEXT });
    ws2.getRow(curRow).getCell(4).value = {
      formula: `D${revRowNum}-D${totalCostRowNum}`,
      result: summary.profit,
    };
    styleDataCell(ws2.getRow(curRow).getCell(4), {
      align: 'right',
      numFmt: CURRENCY_FMT,
      bold: true,
      color: summary.profit >= 0 ? BRAND_GREEN_TEXT : MISMATCH_TEXT,
    });
    curRow += 1;

    ws2.mergeCells(curRow, 1, curRow, 3);
    ws2.getRow(curRow).getCell(1).value = 'Biên lợi nhuận (%)';
    styleDataCell(ws2.getRow(curRow).getCell(1));
    ws2.getRow(curRow).getCell(4).value = summary.marginPercent;
    styleDataCell(ws2.getRow(curRow).getCell(4), { align: 'right', numFmt: PERCENT_FMT });
  }

  ws2.views = [{ state: 'frozen', xSplit: 0, ySplit: hr2 }];
  autoFitColumns(ws2, { startRow: hr2, fixedWidths: { 1: 30, 2: 24, 3: 30, 4: 22 } });

  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}

/** 8. PhieuLuong_<KhoiHoacDA>_YYYY-MM.xlsx (1 sheet per person) */
export async function exportPayslipsExcel(params: {
  items: PayslipViewData[];
  outputPath: string;
  pageSize?: 'A4' | 'A5';
  roundingStep?: RoundingStep;
}): Promise<string> {
  const { items, outputPath, pageSize = 'A5', roundingStep = 1 } = params;
  if (items.length === 0) {
    throw new Error('Không có phiếu lương nào để xuất file Excel.');
  }
  ensureParentDir(outputPath);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HR Manager Community';
  const usedNames = new Set<string>();

  for (const item of items) {
    const sheetName = sanitizeSheetName(`${item.personCode} ${item.fullName}`, usedNames);
    const ws = wb.addWorksheet(sheetName, {
      pageSetup: {
        paperSize: pageSize === 'A4' ? 9 : 11,
        orientation: 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
      },
    });

    // Header
    ws.mergeCells('A1:F1');
    const cName = ws.getCell('A1');
    cName.value = item.company.name.toUpperCase();
    cName.font = { name: FONT_NAME, size: 12, bold: true, color: { argb: WHITE } };
    cName.fill = HEADER_FILL;
    cName.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(1).height = 24;

    ws.mergeCells('A2:F2');
    const cMeta = ws.getCell('A2');
    cMeta.value = [item.company.address, item.company.phone ? `ĐT: ${item.company.phone}` : '']
      .filter(Boolean)
      .join(' | ');
    cMeta.font = { name: FONT_NAME, size: 9, color: { argb: TEXT_MUTED } };
    cMeta.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(2).height = 18;

    ws.mergeCells('A3:F3');
    const title = ws.getCell('A3');
    title.value = `PHIẾU LƯƠNG THÁNG ${formatMonthVi(item.month)}`;
    title.font = { name: FONT_NAME, size: 14, bold: true, color: { argb: BRAND_GREEN } };
    title.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(3).height = 28;

    // Info block
    const infoPairs: Array<[string, string, string, string]> = [
      ['Mã NV:', item.personCode, 'Họ tên:', item.fullName],
      ['Phòng ban / Dự án:', item.departmentOrProject, item.factoryCardCode ? 'Mã thẻ NM:' : 'Chức vụ:', item.factoryCardCode ?? item.position ?? ''],
      ['STK ngân hàng:', item.bankAccount, 'Ngân hàng:', item.bankName],
    ];
    let rIdx = 5;
    for (const [l1, v1, l2, v2] of infoPairs) {
      const r = ws.getRow(rIdx);
      r.getCell(1).value = l1;
      styleDataCell(r.getCell(1), { bold: true, color: TEXT_MUTED });
      ws.mergeCells(rIdx, 2, rIdx, 3);
      r.getCell(2).value = v1;
      styleDataCell(r.getCell(2), { bold: true });
      r.getCell(4).value = l2;
      styleDataCell(r.getCell(4), { bold: true, color: TEXT_MUTED });
      ws.mergeCells(rIdx, 5, rIdx, 6);
      r.getCell(5).value = v2;
      styleDataCell(r.getCell(5), { bold: true });
      rIdx += 1;
    }

    // Attendance summary
    rIdx += 1;
    ws.mergeCells(rIdx, 1, rIdx, 6);
    ws.getRow(rIdx).getCell(1).value = '1. TỔNG HỢP CÔNG';
    styleHeaderCell(ws.getRow(rIdx).getCell(1), SUBHEADER_FILL);
    rIdx += 1;

    for (let i = 0; i < item.attendanceLines.length; i += 2) {
      const left = item.attendanceLines[i];
      const right = item.attendanceLines[i + 1];
      const r = ws.getRow(rIdx);
      ws.mergeCells(rIdx, 1, rIdx, 2);
      r.getCell(1).value = left.label;
      styleDataCell(r.getCell(1));
      r.getCell(3).value = left.value;
      styleDataCell(r.getCell(3), { align: 'right', bold: true });
      ws.mergeCells(rIdx, 4, rIdx, 5);
      r.getCell(4).value = right?.label ?? '';
      styleDataCell(r.getCell(4));
      r.getCell(6).value = right?.value ?? '';
      styleDataCell(r.getCell(6), { align: 'right', bold: true });
      rIdx += 1;
    }

    // 2-column Income / Deductions
    rIdx += 1;
    ws.mergeCells(rIdx, 1, rIdx, 2);
    ws.getRow(rIdx).getCell(1).value = '2. THU NHẬP';
    styleHeaderCell(ws.getRow(rIdx).getCell(1));
    ws.getRow(rIdx).getCell(3).value = 'Số tiền (VND)';
    styleHeaderCell(ws.getRow(rIdx).getCell(3));

    ws.mergeCells(rIdx, 4, rIdx, 5);
    ws.getRow(rIdx).getCell(4).value = '3. KHẤU TRỪ';
    styleHeaderCell(ws.getRow(rIdx).getCell(4));
    ws.getRow(rIdx).getCell(6).value = 'Số tiền (VND)';
    styleHeaderCell(ws.getRow(rIdx).getCell(6));
    rIdx += 1;

    const lineStartRow = rIdx;
    const maxLines = Math.max(1, item.incomeLines.length, item.deductionLines.length);
    for (let i = 0; i < maxLines; i++) {
      const inc = item.incomeLines[i];
      const ded = item.deductionLines[i];
      const r = ws.getRow(rIdx);
      ws.mergeCells(rIdx, 1, rIdx, 2);
      r.getCell(1).value = inc ? `${inc.label}${inc.formula ? ` (${inc.formula})` : ''}` : '';
      styleDataCell(r.getCell(1), { wrapText: true });
      r.getCell(3).value = inc ? inc.amount : '';
      styleDataCell(r.getCell(3), { align: 'right', numFmt: inc ? CURRENCY_FMT : undefined });

      ws.mergeCells(rIdx, 4, rIdx, 5);
      r.getCell(4).value = ded ? `${ded.label}${ded.formula ? ` (${ded.formula})` : ''}` : '';
      styleDataCell(r.getCell(4), { wrapText: true });
      r.getCell(6).value = ded ? ded.amount : '';
      styleDataCell(r.getCell(6), { align: 'right', numFmt: ded ? CURRENCY_FMT : undefined });
      rIdx += 1;
    }
    const lineEndRow = rIdx - 1;

    // Totals row with real SUM formulas
    const tRow = ws.getRow(rIdx);
    ws.mergeCells(rIdx, 1, rIdx, 2);
    tRow.getCell(1).value = 'TỔNG THU NHẬP (GROSS)';
    styleTotalCell(tRow.getCell(1), { align: 'left' });
    setSumFormulaCell(tRow, 3, lineStartRow, lineEndRow, CURRENCY_FMT, item.grossPay);
    ws.mergeCells(rIdx, 4, rIdx, 5);
    tRow.getCell(4).value = 'TỔNG KHẤU TRỪ';
    styleTotalCell(tRow.getCell(4), { align: 'left' });
    setSumFormulaCell(tRow, 6, lineStartRow, lineEndRow, CURRENCY_FMT, item.totalDeductions);
    const grossRowNum = rIdx;
    rIdx += 2;

    // Net pay highlight box
    ws.mergeCells(rIdx, 1, rIdx, 4);
    const netLabel = ws.getRow(rIdx).getCell(1);
    netLabel.value = 'THỰC LĨNH';
    netLabel.fill = HEADER_FILL;
    netLabel.font = { name: FONT_NAME, size: 12, bold: true, color: { argb: WHITE } };
    netLabel.alignment = { vertical: 'middle', horizontal: 'right' };
    netLabel.border = TOTAL_BORDER;

    ws.mergeCells(rIdx, 5, rIdx, 6);
    const netVal = ws.getRow(rIdx).getCell(5);
    const netFormula =
      roundingStep === 1000
        ? `ROUND(C${grossRowNum}-F${grossRowNum},-3)`
        : `C${grossRowNum}-F${grossRowNum}`;
    netVal.value = {
      formula: netFormula,
      result: item.netPay,
    };
    netVal.fill = HEADER_FILL;
    netVal.font = { name: FONT_NAME, size: 13, bold: true, color: { argb: WHITE } };
    netVal.alignment = { vertical: 'middle', horizontal: 'right' };
    netVal.numFmt = CURRENCY_FMT;
    netVal.border = TOTAL_BORDER;
    ws.getRow(rIdx).height = 28;
    rIdx += 1;

    // Words
    const wordsText = item.netPayWords || numberToVietnameseWords(item.netPay);
    ws.mergeCells(rIdx, 1, rIdx, 6);
    const wCell = ws.getRow(rIdx).getCell(1);
    wCell.value = `Bằng chữ: ${wordsText}`;
    wCell.fill = TOTAL_FILL;
    wCell.font = { name: FONT_NAME, size: 10, italic: true, bold: true, color: { argb: BRAND_GREEN } };
    wCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    wCell.border = THIN_BORDER;
    ws.getRow(rIdx).height = 22;
    rIdx += 1;

    if (roundingStep === 1000) {
      ws.mergeCells(rIdx, 1, rIdx, 6);
      const rNote = ws.getRow(rIdx).getCell(1);
      rNote.value = 'Lưu ý: Số tiền thực lĩnh được làm tròn đến 1.000 ₫.';
      rNote.font = { name: FONT_NAME, size: 8, italic: true, color: { argb: TEXT_MUTED } };
      rNote.alignment = { vertical: 'middle', horizontal: 'center' };
      rIdx += 1;
    }

    // Signatures
    rIdx += 1;
    ws.mergeCells(rIdx, 1, rIdx, 6);
    ws.getRow(rIdx).getCell(1).value = `Ngày xuất phiếu: ${item.exportedAt}`;
    ws.getRow(rIdx).getCell(1).font = { name: FONT_NAME, size: 9, italic: true, color: { argb: TEXT_MUTED } };
    ws.getRow(rIdx).getCell(1).alignment = { horizontal: 'right' };
    rIdx += 1;

    ws.mergeCells(rIdx, 1, rIdx, 3);
    ws.getRow(rIdx).getCell(1).value = 'NGƯỜI LẬP BIỂU';
    ws.getRow(rIdx).getCell(1).font = { name: FONT_NAME, size: 10, bold: true, color: { argb: TEXT_PRIMARY } };
    ws.getRow(rIdx).getCell(1).alignment = { horizontal: 'center' };

    ws.mergeCells(rIdx, 4, rIdx, 6);
    ws.getRow(rIdx).getCell(4).value = 'NGƯỜI LAO ĐỘNG XÁC NHẬN';
    ws.getRow(rIdx).getCell(4).font = { name: FONT_NAME, size: 10, bold: true, color: { argb: TEXT_PRIMARY } };
    ws.getRow(rIdx).getCell(4).alignment = { horizontal: 'center' };

    rIdx += 4;
    if (item.company.preparedBy) {
      ws.mergeCells(rIdx, 1, rIdx, 3);
      ws.getRow(rIdx).getCell(1).value = item.company.preparedBy;
      ws.getRow(rIdx).getCell(1).font = { name: FONT_NAME, size: 10, bold: true, color: { argb: TEXT_PRIMARY } };
      ws.getRow(rIdx).getCell(1).alignment = { horizontal: 'center' };
    }

    ws.columns = [
      { width: 18 },
      { width: 16 },
      { width: 15 },
      { width: 18 },
      { width: 16 },
      { width: 15 },
    ];
  }

  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}
