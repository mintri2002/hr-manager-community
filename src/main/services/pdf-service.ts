import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CompanyInfo, PayslipViewData, RoundingStep } from '../../shared/types';
import { renderPayslipHtmlDocument } from './payslip-html';

export interface GeneratePayslipsPdfOptions {
  mode: 'merged' | 'separate';
  outputPathOrDir: string;
  pageSize: 'A4' | 'A5';
  roundingStep?: RoundingStep;
}

/**
 * Removes Windows-forbidden filename characters (<>:"/\|?* and control chars),
 * collapses whitespace/underscores, and strips trailing spaces/dots.
 */
export function sanitizeFileNamePart(raw: string): string {
  const cleaned = String(raw ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._\s]+|[._\s]+$/g, '');
  return cleaned || 'NA';
}

/**
 * Builds Windows-safe per-person PDF filename:
 * PhieuLuong_YYYY-MM_MaNV_HoTen.pdf
 */
export function buildPayslipPdfFilename(item: PayslipViewData): string {
  const monthPart = sanitizeFileNamePart(item.month);
  const codePart = sanitizeFileNamePart(item.personCode);
  const namePart = sanitizeFileNamePart(item.fullName);
  return `PhieuLuong_${monthPart}_${codePart}_${namePart}.pdf`;
}

function resolveUniquePath(dir: string, fileName: string): string {
  const parsed = path.parse(fileName);
  let candidate = path.join(dir, fileName);
  let counter = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${parsed.name}_${counter}${parsed.ext}`);
    counter += 1;
  }
  return candidate;
}

async function renderHtmlToPdfBuffer(html: string, pageSize: 'A4' | 'A5'): Promise<Buffer> {
  // Dynamically require electron so Node/Vitest unit tests can import filename helpers safely
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electron = require('electron') as typeof import('electron');
  const { BrowserWindow } = electron;
  if (!BrowserWindow) {
    throw new Error('Electron BrowserWindow không khả dụng trong môi trường hiện tại.');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-payslip-pdf-'));
  const tmpHtmlPath = path.join(tmpDir, 'payslip.html');
  fs.writeFileSync(tmpHtmlPath, html, 'utf-8');

  const win = new BrowserWindow({
    show: false,
    width: pageSize === 'A4' ? 900 : 680,
    height: pageSize === 'A4' ? 1280 : 960,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
    },
  });

  try {
    await win.loadFile(tmpHtmlPath);
    const pdfData = await win.webContents.printToPDF({
      pageSize,
      printBackground: true,
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    return Buffer.from(pdfData);
  } finally {
    if (!win.isDestroyed()) {
      win.destroy();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Generates offline PDF payslips using hidden Electron BrowserWindow + printToPDF.
 * - mode 'merged': writes 1 multi-page PDF to options.outputPathOrDir
 * - mode 'separate': writes 1 PDF per person into options.outputPathOrDir
 */
export async function generatePayslipsPdf(
  items: PayslipViewData[],
  company: CompanyInfo,
  options: GeneratePayslipsPdfOptions,
): Promise<string[]> {
  if (items.length === 0) {
    return [];
  }

  if (options.mode === 'merged') {
    const outPath = options.outputPathOrDir;
    const parent = path.dirname(outPath);
    if (parent && !fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true });
    }
    const html = renderPayslipHtmlDocument(items, company, options.pageSize, {
      roundingStep: options.roundingStep,
    });
    const pdfBuffer = await renderHtmlToPdfBuffer(html, options.pageSize);
    fs.writeFileSync(outPath, pdfBuffer);
    return [outPath];
  }

  const outDir = options.outputPathOrDir;
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const outputPaths: string[] = [];
  for (const item of items) {
    const html = renderPayslipHtmlDocument([item], company, options.pageSize, {
      roundingStep: options.roundingStep,
    });
    const pdfBuffer = await renderHtmlToPdfBuffer(html, options.pageSize);
    const targetPath = resolveUniquePath(outDir, buildPayslipPdfFilename(item));
    fs.writeFileSync(targetPath, pdfBuffer);
    outputPaths.push(targetPath);
  }
  return outputPaths;
}
