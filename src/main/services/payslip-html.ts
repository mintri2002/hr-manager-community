import fs from 'node:fs';
import path from 'node:path';
import { numberToVietnameseWords } from '../../shared/number-to-vi-words';
import type { CompanyInfo, FormulaLine, PayslipViewData, RoundingStep } from '../../shared/types';

export interface RenderPayslipOptions {
  roundingStep?: RoundingStep;
}

const FONT_WEIGHTS = [400, 500, 600, 700] as const;
const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const MAX_LOGO_DATA_URI_CHARS = 7 * 1024 * 1024;
const SAFE_IMAGE_DATA_URI_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/i;

let cachedFontCss: string | null = null;

function escapeHtml(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatVnd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${safe.toLocaleString('vi-VN')} ₫`;
}

function formatMonthVi(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  return match ? `${match[2]}/${match[1]}` : month;
}

function resolveFontFilesDir(): string | null {
  const candidates: string[] = [];
  try {
    const pkgJsonPath = require.resolve('@fontsource/be-vietnam-pro/package.json');
    candidates.push(path.join(path.dirname(pkgJsonPath), 'files'));
  } catch {
    // Package resolution fallback below
  }
  candidates.push(
    path.resolve(__dirname, '../../node_modules/@fontsource/be-vietnam-pro/files'),
    path.resolve(__dirname, '../../../node_modules/@fontsource/be-vietnam-pro/files'),
    path.resolve(process.cwd(), 'node_modules/@fontsource/be-vietnam-pro/files'),
  );
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    candidates.push(
      path.join(resourcesPath, 'fonts', 'be-vietnam-pro', 'files'),
      path.join(resourcesPath, 'fonts', 'be-vietnam-pro'),
      path.join(resourcesPath, 'app.asar.unpacked', 'node_modules/@fontsource/be-vietnam-pro/files'),
    );
  }
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

/**
 * Loads @fontsource/be-vietnam-pro woff2 files as inline base64 data URLs
 * so Chromium printToPDF renders crisp Vietnamese accents 100% offline.
 */
function getEmbeddedFontCss(): string {
  if (cachedFontCss !== null) return cachedFontCss;

  const fontDir = resolveFontFilesDir();
  if (!fontDir) {
    cachedFontCss = '';
    return cachedFontCss;
  }

  const subsets: Array<{ name: string; unicodeRange: string }> = [
    {
      name: 'vietnamese',
      unicodeRange:
        'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB',
    },
    {
      name: 'latin',
      unicodeRange:
        'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
    },
  ];

  const rules: string[] = [];
  for (const weight of FONT_WEIGHTS) {
    for (const subset of subsets) {
      const filePath = path.join(fontDir, `be-vietnam-pro-${subset.name}-${weight}-normal.woff2`);
      if (!fs.existsSync(filePath)) continue;
      try {
        const b64 = fs.readFileSync(filePath).toString('base64');
        rules.push(
          `@font-face{font-family:'Be Vietnam Pro';font-style:normal;font-weight:${weight};font-display:block;src:url('data:font/woff2;base64,${b64}') format('woff2');unicode-range:${subset.unicodeRange};}`,
        );
      } catch {
        // Ignore individual unreadable font file and fall back gracefully
      }
    }
  }

  cachedFontCss = rules.join('\n');
  return cachedFontCss;
}

function matchesImageMagicBytes(buf: Buffer, ext: string): boolean {
  if (ext === '.png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (ext === '.webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

/**
 * Validates and loads a logo image strictly as a safe base64 PNG/JPEG/WEBP data URL.
 * Rejects SVG, file:// URIs, UNC paths, relative paths, oversized files, and mismatched magic bytes.
 */
export function readSafeImageDataUrl(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (/^data:/i.test(trimmed)) {
    if (trimmed.length > MAX_LOGO_DATA_URI_CHARS) return null;
    const match = SAFE_IMAGE_DATA_URI_RE.exec(trimmed);
    if (!match) return null;
    const b64Clean = match[2].replace(/\s+/g, '');
    if (!b64Clean) return null;
    const decodedBytes = Buffer.byteLength(b64Clean, 'base64');
    if (decodedBytes === 0 || decodedBytes > MAX_LOGO_BYTES) return null;
    return trimmed;
  }

  if (/^[\\/]{2}/.test(trimmed) || /^file:/i.test(trimmed)) return null;
  if (!path.isAbsolute(trimmed)) return null;

  const ext = path.extname(trimmed).toLowerCase();
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.webp'
          ? 'image/webp'
          : null;
  if (!mime) return null;

  try {
    const stat = fs.statSync(trimmed);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_LOGO_BYTES) return null;
    const buf = fs.readFileSync(trimmed);
    if (buf.length === 0 || buf.length > MAX_LOGO_BYTES) return null;
    if (!matchesImageMagicBytes(buf, ext)) return null;
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

let cachedDefaultLogoDataUrl: string | null | undefined = undefined;

function getDefaultBrandLogoDataUrl(): string | null {
  if (cachedDefaultLogoDataUrl !== undefined) return cachedDefaultLogoDataUrl;
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    resourcesPath ? path.join(resourcesPath, 'brand', 'app-logo-full.png') : '',
    path.resolve(__dirname, '../../src/renderer/assets/app-logo-full.png'),
    path.resolve(__dirname, '../../../src/renderer/assets/app-logo-full.png'),
    path.resolve(process.cwd(), 'src/renderer/assets/app-logo-full.png'),
  ].filter(Boolean);

  for (const filePath of candidates) {
    const dataUrl = readSafeImageDataUrl(filePath);
    if (dataUrl) {
      cachedDefaultLogoDataUrl = dataUrl;
      return dataUrl;
    }
  }
  cachedDefaultLogoDataUrl = null;
  return null;
}

function renderBrandBadge(company: CompanyInfo): string {
  const hasExplicitLogo = typeof company.logoPath === 'string' && company.logoPath.trim().length > 0;
  const logoSrc = hasExplicitLogo
    ? readSafeImageDataUrl(company.logoPath)
    : getDefaultBrandLogoDataUrl();
  if (logoSrc) {
    return `<img class="brand-logo" src="${escapeHtml(logoSrc)}" alt="${escapeHtml(company.name)}" />`;
  }
  return `<div class="brand-monogram" aria-hidden="true">HR</div>`;
}

function renderFormulaRows(lines: FormulaLine[], emptyText: string): string {
  if (lines.length === 0) {
    return `<tr><td class="empty-cell" colspan="2">${escapeHtml(emptyText)}</td></tr>`;
  }
  return lines
    .map(
      (line) => `
      <tr>
        <td class="item-cell">
          <div class="item-label">${escapeHtml(line.label)}</div>
          ${line.formula ? `<div class="item-formula">${escapeHtml(line.formula)}</div>` : ''}
        </td>
        <td class="amount-cell">${escapeHtml(formatVnd(line.amount))}</td>
      </tr>`,
    )
    .join('\n');
}

function renderSinglePayslip(
  item: PayslipViewData,
  fallbackCompany: CompanyInfo,
  roundingStep: RoundingStep,
): string {
  const company = item.company?.name ? item.company : fallbackCompany;
  const words = item.netPayWords || numberToVietnameseWords(item.netPay);
  const companyMetaParts = [
    company.address,
    company.phone ? `ĐT: ${company.phone}` : '',
    company.taxCode ? `MST: ${company.taxCode}` : '',
  ].filter(Boolean);

  const attendanceCells = item.attendanceLines
    .map(
      (line) => `
      <div class="att-item">
        <span class="att-label">${escapeHtml(line.label)}</span>
        <span class="att-value">${escapeHtml(line.value)}</span>
      </div>`,
    )
    .join('\n');

  const metaItems: Array<{ label: string; value: string }> = [
    { label: 'Mã nhân viên', value: item.personCode },
    { label: 'Họ và tên', value: item.fullName },
    { label: item.scope === 'outsourced' ? 'Bộ phận / Dự án' : 'Phòng ban', value: item.departmentOrProject },
  ];
  if (item.factoryCardCode) {
    metaItems.push({ label: 'Mã thẻ / Chấm công', value: item.factoryCardCode });
  } else if (item.position) {
    metaItems.push({ label: 'Chức vụ', value: item.position });
  }
  metaItems.push({
    label: 'Tài khoản nhận lương',
    value: [item.bankAccount, item.bankName].filter(Boolean).join(' — ') || 'Tiền mặt / Chưa cập nhật',
  });

  const roundingNoteHtml =
    roundingStep === 1000
      ? `<div class="rounding-note">Lưu ý: Số tiền thực lĩnh được làm tròn đến 1.000 ₫ theo cấu hình hệ thống.</div>`
      : '';

  const directorSignature = company.directorName
    ? `<div class="sig-col">
        <div class="sig-title">Giám đốc</div>
        <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
        <div class="sig-name">${escapeHtml(company.directorName)}</div>
      </div>`
    : '';

  return `
  <section class="payslip-page">
    <div class="top-accent"></div>
    <header class="payslip-header">
      <div class="brand-block">
        ${renderBrandBadge(company)}
        <div class="brand-info">
          <div class="company-name">${escapeHtml(company.name)}</div>
          ${companyMetaParts.length > 0 ? `<div class="company-meta">${escapeHtml(companyMetaParts.join('  •  '))}</div>` : ''}
        </div>
      </div>
      <div class="title-block">
        <div class="doc-title">PHIẾU LƯƠNG THÁNG ${escapeHtml(formatMonthVi(item.month))}</div>
        <div class="doc-scope">${item.scope === 'outsourced' ? 'Khối Nhân sự theo ca / dự án' : 'Khối Văn phòng nội bộ'}</div>
      </div>
    </header>

    <div class="employee-card">
      ${metaItems
        .map(
          (m) => `
        <div class="meta-item">
          <span class="meta-label">${escapeHtml(m.label)}</span>
          <span class="meta-value">${escapeHtml(m.value)}</span>
        </div>`,
        )
        .join('\n')}
    </div>

    <div class="section-block">
      <div class="section-title">1. Tổng hợp công trong kỳ</div>
      <div class="att-grid">
        ${attendanceCells}
      </div>
    </div>

    <div class="two-col">
      <div class="col-box">
        <div class="section-title">2. Thu nhập</div>
        <table class="money-table">
          <tbody>
            ${renderFormulaRows(item.incomeLines, 'Không có khoản thu nhập')}
          </tbody>
          <tfoot>
            <tr>
              <td>Tổng thu nhập (Gross)</td>
              <td class="amount-cell">${escapeHtml(formatVnd(item.grossPay))}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div class="col-box">
        <div class="section-title section-title-ded">3. Khấu trừ &amp; Tạm ứng</div>
        <table class="money-table">
          <tbody>
            ${renderFormulaRows(item.deductionLines, 'Không có khoản khấu trừ')}
          </tbody>
          <tfoot>
            <tr>
              <td>Tổng khấu trừ</td>
              <td class="amount-cell">${escapeHtml(formatVnd(item.totalDeductions))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>

    <div class="net-box">
      <div class="net-top">
        <span class="net-label">THỰC LĨNH</span>
        <span class="net-amount">${escapeHtml(formatVnd(item.netPay))}</span>
      </div>
      <div class="net-words">Bằng chữ: <strong>${escapeHtml(words)}</strong></div>
      ${roundingNoteHtml}
    </div>

    <footer class="payslip-footer">
      <div class="export-date">Ngày xuất phiếu: ${escapeHtml(item.exportedAt)}</div>
      <div class="sig-grid">
        <div class="sig-col">
          <div class="sig-title">Người lập biểu</div>
          <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
          <div class="sig-name">${escapeHtml(company.preparedBy || '')}</div>
        </div>
        ${directorSignature}
        <div class="sig-col">
          <div class="sig-title">Người lao động xác nhận</div>
          <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
          <div class="sig-name">${escapeHtml(item.fullName)}</div>
        </div>
      </div>
    </footer>
  </section>`;
}

/**
 * Renders one or more payslips into a standalone 100%-offline HTML document
 * ready for Electron BrowserWindow.webContents.printToPDF().
 */
export function renderPayslipHtmlDocument(
  items: PayslipViewData[],
  company: CompanyInfo,
  pageSize: 'A4' | 'A5',
  options?: RenderPayslipOptions,
): string {
  const roundingStep: RoundingStep = options?.roundingStep === 1000 ? 1000 : 1;
  const isA5 = pageSize === 'A5';
  const fontCss = getEmbeddedFontCss();

  const pagesHtml = items.map((item) => renderSinglePayslip(item, company, roundingStep)).join('\n');

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:;" />
  <title>Phiếu lương - ${escapeHtml(company.name)}</title>
  <style>
    ${fontCss}
    @page {
      size: ${pageSize} portrait;
      margin: ${isA5 ? '7mm' : '10mm'};
    }
    * {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #FFFFFF;
      color: #0F172A;
      font-family: 'Be Vietnam Pro', 'Segoe UI', Arial, sans-serif;
      font-size: ${isA5 ? '9.5px' : '11.5px'};
      line-height: 1.4;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .payslip-page {
      position: relative;
      background: #FFFFFF;
      border: 1px solid #DCE3EE;
      border-radius: 6px;
      padding: ${isA5 ? '10px 12px 12px' : '16px 20px 18px'};
      page-break-after: always;
      break-after: page;
    }
    .payslip-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .top-accent {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 5px;
      background: linear-gradient(90deg, #1B365D 0%, #2B548E 72%, #E85D1A 100%);
      border-radius: 5px 5px 0 0;
    }
    .payslip-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      padding-top: 6px;
      padding-bottom: ${isA5 ? '8px' : '12px'};
      border-bottom: 1.5px solid #1B365D;
    }
    .brand-block {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .brand-logo {
      width: ${isA5 ? '36px' : '46px'};
      height: ${isA5 ? '36px' : '46px'};
      object-fit: contain;
      border-radius: 4px;
      flex-shrink: 0;
    }
    .brand-monogram {
      width: ${isA5 ? '36px' : '46px'};
      height: ${isA5 ? '36px' : '46px'};
      border-radius: 6px;
      background: #1B365D;
      color: #FFFFFF;
      font-weight: 700;
      font-size: ${isA5 ? '14px' : '18px'};
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      letter-spacing: 0.5px;
    }
    .company-name {
      font-size: ${isA5 ? '11.5px' : '14px'};
      font-weight: 700;
      color: #1B365D;
      text-transform: uppercase;
    }
    .company-meta {
      font-size: ${isA5 ? '8px' : '9.5px'};
      color: #526075;
      margin-top: 2px;
    }
    .title-block {
      text-align: right;
      flex-shrink: 0;
    }
    .doc-title {
      font-size: ${isA5 ? '12px' : '15px'};
      font-weight: 700;
      color: #0F172A;
    }
    .doc-scope {
      display: inline-block;
      margin-top: 3px;
      padding: 2px 7px;
      border-radius: 99px;
      background: #EBF2FA;
      color: #1B365D;
      font-size: ${isA5 ? '8px' : '9.5px'};
      font-weight: 600;
    }
    .employee-card {
      margin-top: ${isA5 ? '8px' : '12px'};
      background: #F5F7FA;
      border: 1px solid #DCE3EE;
      border-radius: 5px;
      padding: ${isA5 ? '6px 9px' : '9px 12px'};
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: ${isA5 ? '4px 12px' : '6px 18px'};
    }
    .meta-item {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      border-bottom: 1px dashed #DCE3EE;
      padding-bottom: 2px;
    }
    .meta-label {
      color: #526075;
      flex-shrink: 0;
    }
    .meta-value {
      font-weight: 600;
      color: #0F172A;
      text-align: right;
    }
    .section-block {
      margin-top: ${isA5 ? '8px' : '12px'};
    }
    .section-title {
      background: #1B365D;
      color: #FFFFFF;
      font-weight: 600;
      font-size: ${isA5 ? '9px' : '10.5px'};
      padding: ${isA5 ? '3px 7px' : '5px 9px'};
      border-radius: 4px 4px 0 0;
      text-transform: uppercase;
      letter-spacing: 0.3px;
    }
    .section-title-ded {
      background: #2B548E;
    }
    .att-grid {
      border: 1px solid #DCE3EE;
      border-top: none;
      border-radius: 0 0 4px 4px;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .att-item {
      display: flex;
      justify-content: space-between;
      padding: ${isA5 ? '3px 7px' : '4px 10px'};
      border-bottom: 1px solid #DCE3EE;
      border-right: 1px solid #DCE3EE;
    }
    .att-label {
      color: #526075;
    }
    .att-value {
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .two-col {
      margin-top: ${isA5 ? '8px' : '12px'};
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: ${isA5 ? '8px' : '12px'};
      align-items: stretch;
    }
    .col-box {
      display: flex;
      flex-direction: column;
    }
    .money-table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid #DCE3EE;
      border-top: none;
      flex: 1;
    }
    .money-table td {
      padding: ${isA5 ? '3px 6px' : '5px 8px'};
      border-bottom: 1px solid #DCE3EE;
      vertical-align: top;
    }
    .item-label {
      font-weight: 500;
      color: #0F172A;
    }
    .item-formula {
      font-size: ${isA5 ? '7.5px' : '8.8px'};
      color: #526075;
    }
    .amount-cell {
      text-align: right;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
      font-weight: 500;
    }
    .empty-cell {
      text-align: center;
      color: #526075;
      font-style: italic;
      padding: 10px 6px;
    }
    .money-table tfoot td {
      background: #F5F7FA;
      font-weight: 700;
      border-top: 1.5px solid #1B365D;
      border-bottom: none;
      color: #0F172A;
    }
    .net-box {
      margin-top: ${isA5 ? '9px' : '14px'};
      background: #EBF2FA;
      border: 1.5px solid #1B365D;
      border-radius: 6px;
      padding: ${isA5 ? '8px 11px' : '11px 16px'};
      break-inside: avoid;
    }
    .net-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .net-label {
      font-size: ${isA5 ? '11px' : '13px'};
      font-weight: 700;
      color: #1B365D;
    }
    .net-amount {
      font-size: ${isA5 ? '16px' : '21px'};
      font-weight: 700;
      color: #1B365D;
      font-variant-numeric: tabular-nums;
    }
    .net-words {
      margin-top: 4px;
      padding-top: 4px;
      border-top: 1px dashed #2B548E;
      font-size: ${isA5 ? '9px' : '10.5px'};
      color: #0F172A;
      font-style: italic;
    }
    .rounding-note {
      margin-top: 3px;
      font-size: ${isA5 ? '7.8px' : '9px'};
      color: #526075;
    }
    .payslip-footer {
      margin-top: ${isA5 ? '10px' : '16px'};
      break-inside: avoid;
    }
    .export-date {
      text-align: right;
      font-size: ${isA5 ? '8px' : '9.5px'};
      color: #526075;
      font-style: italic;
      margin-bottom: ${isA5 ? '6px' : '8px'};
    }
    .sig-grid {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      text-align: center;
    }
    .sig-col {
      flex: 1;
    }
    .sig-title {
      font-weight: 700;
      font-size: ${isA5 ? '9px' : '10.5px'};
      color: #0F172A;
    }
    .sig-sub {
      font-size: ${isA5 ? '7.8px' : '9px'};
      color: #526075;
      font-style: italic;
    }
    .sig-name {
      margin-top: ${isA5 ? '28px' : '40px'};
      font-weight: 600;
      font-size: ${isA5 ? '9px' : '10.5px'};
      color: #0F172A;
    }
  </style>
</head>
<body>
${pagesHtml}
</body>
</html>`;
}
