import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import appLogoFull from '../assets/app-logo-full.png';
import {
  Building2,
  CalendarCheck2,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  GitCompareArrows,
  HardHat,
  Printer,
  RefreshCw,
  Search,
  Banknote,
  Users,
  Wallet,
  Clock,
  ClipboardList,
} from 'lucide-react';
import type {
  AdvanceScope,
  CompanyInfo,
  ExportResult,
  FormulaLine,
  PayslipViewData,
  Project,
  RoundingStep,
} from '../../shared/types';
import { EmptyState, Modal, StatusBadge, useToast } from '../components/ui';
import {
  formatMonthVi,
  formatVnd,
  getErrorMessage,
} from '../lib/format';

export interface ReportsPayslipsPageProps {
  month: string;
  roundingStep: RoundingStep;
  companyInfo?: CompanyInfo;
}

type ExportFormat = 'pdf_merged' | 'pdf_separate' | 'excel_merged' | 'excel_separate';
type PageSize = 'A4' | 'A5';

type ReportType =
  | 'office_attendance'
  | 'annual_leave'
  | 'office_payroll'
  | 'project_attendance'
  | 'reconciliation'
  | 'salary_advances'
  | 'project_payroll';

type TemplateType = 'office_attendance' | 'outsourced_workers' | 'partner_attendance';

interface RosterItem {
  id: number;
  code: string;
  factoryCardCode?: string;
  fullName: string;
  subtitle: string;
  netPay: number;
  statusLabel: string;
  statusTone: 'success' | 'warning' | 'neutral';
  isFromSnapshot: boolean;
}

interface LastExportBanner {
  label: string;
  fileCount: number;
  primaryPath: string;
  message?: string;
}

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function escapeHtml(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderFormulaRowsHtml(lines: FormulaLine[], emptyText: string): string {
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

function buildPreviewHtmlDocument(
  items: PayslipViewData[],
  pageSize: PageSize,
  roundingStep: RoundingStep,
  logoDataUrl: string | null,
  fallbackCompany?: CompanyInfo,
): string {
  const isA5 = pageSize === 'A5';
  const safeLogo =
    logoDataUrl && /^data:image\/(png|jpeg|webp);base64,/i.test(logoDataUrl)
      ? logoDataUrl
      : null;

  const pagesHtml = items
    .map((item) => {
      const company = item.company?.name
        ? item.company
        : (fallbackCompany ?? {
            name: 'Công ty của bạn',
            address: '',
            phone: '',
            taxCode: '',
            logoPath: null,
            preparedBy: '',
            directorName: '',
          });

      const companyMeta = [
        company.address,
        company.phone ? `ĐT: ${company.phone}` : '',
        company.taxCode ? `MST: ${company.taxCode}` : '',
      ]
        .filter(Boolean)
        .join('  •  ');

      const brandBadge = safeLogo
        ? `<img class="brand-logo" src="${escapeHtml(safeLogo)}" alt="${escapeHtml(company.name)}" />`
        : `<div class="brand-monogram">HR</div>`;

      const metaItems: Array<{ label: string; value: string }> = [
        { label: 'Mã nhân viên', value: item.personCode },
        { label: 'Họ và tên', value: item.fullName },
        {
          label: item.scope === 'outsourced' ? 'Bộ phận / Dự án' : 'Phòng ban',
          value: item.departmentOrProject,
        },
      ];
      if (item.factoryCardCode) {
        metaItems.push({ label: 'Mã thẻ / Chấm công', value: item.factoryCardCode });
      } else if (item.position) {
        metaItems.push({ label: 'Chức vụ', value: item.position });
      }
      metaItems.push({
        label: 'Tài khoản nhận lương',
        value:
          [item.bankAccount, item.bankName].filter(Boolean).join(' — ') ||
          'Tiền mặt / Chưa cập nhật',
      });

      const attHtml = item.attendanceLines
        .map(
          (line) => `
          <div class="att-item">
            <span class="att-label">${escapeHtml(line.label)}</span>
            <span class="att-value">${escapeHtml(line.value)}</span>
          </div>`,
        )
        .join('\n');

      const directorSig = company.directorName
        ? `<div class="sig-col">
            <div class="sig-title">Giám đốc</div>
            <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
            <div class="sig-name">${escapeHtml(company.directorName)}</div>
          </div>`
        : '';

      const roundingNote =
        roundingStep === 1000
          ? `<div class="rounding-note">Lưu ý: Thực lĩnh được làm tròn đến 1.000 ₫ theo cấu hình hệ thống.</div>`
          : '';

      return `
      <section class="payslip-page">
        <div class="top-accent"></div>
        <header class="payslip-header">
          <div class="brand-block">
            ${brandBadge}
            <div class="brand-info">
              <div class="company-name">${escapeHtml(company.name)}</div>
              ${companyMeta ? `<div class="company-meta">${escapeHtml(companyMeta)}</div>` : ''}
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
          <div class="att-grid">${attHtml}</div>
        </div>

        <div class="two-col">
          <div class="col-box">
            <div class="section-title">2. Thu nhập</div>
            <table class="money-table">
              <tbody>${renderFormulaRowsHtml(item.incomeLines, 'Không có khoản thu nhập')}</tbody>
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
              <tbody>${renderFormulaRowsHtml(item.deductionLines, 'Không có khoản khấu trừ')}</tbody>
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
          <div class="net-words">Bằng chữ: <strong>${escapeHtml(item.netPayWords)}</strong></div>
          ${roundingNote}
        </div>

        <footer class="payslip-footer">
          <div class="export-date">Ngày xuất phiếu: ${escapeHtml(item.exportedAt)}</div>
          <div class="sig-grid">
            <div class="sig-col">
              <div class="sig-title">Người lập biểu</div>
              <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
              <div class="sig-name">${escapeHtml(company.preparedBy || '')}</div>
            </div>
            ${directorSig}
            <div class="sig-col">
              <div class="sig-title">Người lao động xác nhận</div>
              <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
              <div class="sig-name">${escapeHtml(item.fullName)}</div>
            </div>
          </div>
        </footer>
      </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;" />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      background: #E9EFEA;
      color: #0F172A;
      font-family: 'Be Vietnam Pro', 'Segoe UI', Arial, sans-serif;
      font-size: ${isA5 ? '10.5px' : '12px'};
      line-height: 1.45;
    }
    .payslip-page {
      position: relative;
      max-width: ${isA5 ? '560px' : '780px'};
      margin: 0 auto 18px;
      background: #FFFFFF;
      border: 1px solid #D5E1D9;
      border-radius: 6px;
      padding: ${isA5 ? '14px 16px 16px' : '20px 24px 22px'};
      box-shadow: 0 3px 10px rgba(8, 48, 24, 0.08);
    }
    .payslip-page:last-child { margin-bottom: 0; }
    .top-accent {
      position: absolute; top: 0; left: 0; right: 0; height: 5px;
      background: linear-gradient(90deg, #1B365D 0%, #2B548E 72%, #E85D1A 100%);
      border-radius: 5px 5px 0 0;
    }
    .payslip-header {
      display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;
      padding-top: 6px; padding-bottom: 10px; border-bottom: 1.5px solid #1B365D;
    }
    .brand-block { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .brand-logo { width: ${isA5 ? '38px' : '48px'}; height: ${isA5 ? '38px' : '48px'}; object-fit: contain; border-radius: 4px; flex-shrink: 0; }
    .brand-monogram {
      width: ${isA5 ? '38px' : '48px'}; height: ${isA5 ? '38px' : '48px'}; border-radius: 6px;
      background: #1B365D; color: #FFFFFF; font-weight: 700; font-size: ${isA5 ? '14px' : '18px'};
      display: flex; align-items: center; justify-content: center; flex-shrink: 0;
    }
    .company-name { font-size: ${isA5 ? '12px' : '14.5px'}; font-weight: 700; color: #1B365D; text-transform: uppercase; }
    .company-meta { font-size: ${isA5 ? '8.5px' : '10px'}; color: #526075; margin-top: 2px; }
    .title-block { text-align: right; flex-shrink: 0; }
    .doc-title { font-size: ${isA5 ? '12.5px' : '15.5px'}; font-weight: 700; color: #0F172A; }
    .doc-scope {
      display: inline-block; margin-top: 4px; padding: 2px 8px; border-radius: 99px;
      background: #EBF2FA; color: #1B365D; font-size: ${isA5 ? '8.5px' : '10px'}; font-weight: 600;
    }
    .employee-card {
      margin-top: 10px; background: #F5F7FA; border: 1px solid #DCE3EE; border-radius: 5px;
      padding: 8px 11px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px 14px;
    }
    .meta-item { display: flex; justify-content: space-between; gap: 8px; border-bottom: 1px dashed #DCE3EE; padding-bottom: 2px; }
    .meta-label { color: #526075; flex-shrink: 0; }
    .meta-value { font-weight: 600; color: #0F172A; text-align: right; }
    .section-block { margin-top: 10px; }
    .section-title {
      background: #1B365D; color: #FFFFFF; font-weight: 600; font-size: ${isA5 ? '9.5px' : '11px'};
      padding: 4px 8px; border-radius: 4px 4px 0 0; text-transform: uppercase; letter-spacing: 0.3px;
    }
    .section-title-ded { background: #2B548E; }
    .att-grid {
      border: 1px solid #DCE3EE; border-top: none; border-radius: 0 0 4px 4px;
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .att-item {
      display: flex; justify-content: space-between; padding: 4px 9px;
      border-bottom: 1px solid #DCE3EE; border-right: 1px solid #DCE3EE;
    }
    .att-label { color: #526075; }
    .att-value { font-weight: 600; font-variant-numeric: tabular-nums; }
    .two-col {
      margin-top: 10px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; align-items: stretch;
    }
    .col-box { display: flex; flex-direction: column; }
    .money-table { width: 100%; border-collapse: collapse; border: 1px solid #DCE3EE; border-top: none; flex: 1; }
    .money-table td { padding: 4px 7px; border-bottom: 1px solid #DCE3EE; vertical-align: top; }
    .item-label { font-weight: 500; color: #0F172A; }
    .item-formula { font-size: ${isA5 ? '8px' : '9px'}; color: #526075; }
    .amount-cell { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 500; }
    .empty-cell { text-align: center; color: #526075; font-style: italic; padding: 10px 6px; }
    .money-table tfoot td { background: #F5F7FA; font-weight: 700; border-top: 1.5px solid #1B365D; border-bottom: none; }
    .net-box {
      margin-top: 12px; background: #EBF2FA; border: 1.5px solid #1B365D; border-radius: 6px; padding: 10px 14px;
    }
    .net-top { display: flex; justify-content: space-between; align-items: center; }
    .net-label { font-size: ${isA5 ? '11.5px' : '13px'}; font-weight: 700; color: #1B365D; }
    .net-amount { font-size: ${isA5 ? '17px' : '21px'}; font-weight: 700; color: #1B365D; font-variant-numeric: tabular-nums; }
    .net-words { margin-top: 4px; padding-top: 4px; border-top: 1px dashed #2B548E; font-size: ${isA5 ? '9.5px' : '10.5px'}; font-style: italic; }
    .rounding-note { margin-top: 3px; font-size: 8.5px; color: #526075; }
    .payslip-footer { margin-top: 14px; }
    .export-date { text-align: right; font-size: 9px; color: #526075; font-style: italic; margin-bottom: 6px; }
    .sig-grid { display: flex; justify-content: space-between; gap: 12px; text-align: center; }
    .sig-col { flex: 1; }
    .sig-title { font-weight: 700; font-size: ${isA5 ? '9.5px' : '10.5px'}; }
    .sig-sub { font-size: 8.5px; color: #526075; font-style: italic; }
    .sig-name { margin-top: ${isA5 ? '30px' : '40px'}; font-weight: 600; font-size: ${isA5 ? '9.5px' : '10.5px'}; }
  </style>
</head>
<body>${pagesHtml}</body>
</html>`;
}

const EXPORT_FORMAT_OPTIONS: Array<{
  id: ExportFormat;
  label: string;
  desc: string;
  kind: 'pdf' | 'excel';
}> = [
  {
    id: 'pdf_merged',
    label: 'PDF gộp 1 file',
    desc: 'Mỗi nhân sự 1 trang để in hàng loạt',
    kind: 'pdf',
  },
  {
    id: 'pdf_separate',
    label: 'PDF tách riêng từng người',
    desc: 'PhieuLuong_YYYY-MM_MaNV_HoTen.pdf',
    kind: 'pdf',
  },
  {
    id: 'excel_merged',
    label: 'Excel mỗi người 1 sheet',
    desc: '1 workbook gộp, tiện chỉnh sửa thêm',
    kind: 'excel',
  },
  {
    id: 'excel_separate',
    label: 'Excel tách riêng từng file',
    desc: 'Mỗi nhân sự 1 file .xlsx độc lập',
    kind: 'excel',
  },
];

interface ReportCardConfig {
  type: ReportType;
  title: string;
  description: string;
  filenameHint: (month: string, projectCode: string, allMonthsAdvances: boolean) => string;
  needsProject: boolean;
  icon: React.ComponentType<{ className?: string }>;
  group: 'office' | 'outsourced';
}

const REPORT_CARDS: ReportCardConfig[] = [
  {
    type: 'office_attendance',
    title: 'Bảng công Văn phòng',
    description: 'Lưới chấm công 31 ngày, tổng hợp ký hiệu X/N/P/L/KL/M và giờ OT.',
    filenameHint: (m) => `BangCong_VanPhong_${m}.xlsx`,
    needsProject: false,
    icon: CalendarCheck2,
    group: 'office',
  },
  {
    type: 'annual_leave',
    title: 'Sổ phép năm',
    description: 'Quỹ phép năm toàn bộ nhân viên VP kèm sheet danh sách đơn nghỉ.',
    filenameHint: (m) => `SoPhepNam_${m.slice(0, 4)}.xlsx`,
    needsProject: false,
    icon: CalendarDays,
    group: 'office',
  },
  {
    type: 'office_payroll',
    title: 'Bảng lương Văn phòng',
    description: 'Thu nhập, phụ cấp, KPI, BHXH, tạm ứng, khấu trừ, thực lĩnh & STK.',
    filenameHint: (m) => `BangLuong_VanPhong_${m}.xlsx`,
    needsProject: false,
    icon: Wallet,
    group: 'office',
  },
  {
    type: 'project_attendance',
    title: 'Bảng công Dự án',
    description: 'Chi tiết chấm công theo ngày (1–31) hoặc bảng tổng hợp kỳ của nhà máy.',
    filenameHint: (m, code) => `BangCong_DuAn_${code || 'MaDA'}_${m}.xlsx`,
    needsProject: true,
    icon: Clock,
    group: 'outsourced',
  },
  {
    type: 'reconciliation',
    title: 'Biên bản đối chiếu bảng công',
    description: 'So sánh 3 nhóm cột Nội bộ / Đối tác / Chênh lệch và số chốt cuối cùng.',
    filenameHint: (m, code) => `DoiChieuCong_${code || 'MaDA'}_${m}.xlsx`,
    needsProject: true,
    icon: GitCompareArrows,
    group: 'outsourced',
  },
  {
    type: 'salary_advances',
    title: 'Sổ tạm ứng lương',
    description: 'Danh sách chi tiết các phiếu tạm ứng và tổng hợp theo nhân sự/dự án.',
    filenameHint: (m, _code, all) => (all ? 'SoTamUng_TatCa.xlsx' : `SoTamUng_${m}.xlsx`),
    needsProject: false,
    icon: Banknote,
    group: 'outsourced',
  },
  {
    type: 'project_payroll',
    title: 'Bảng lương & Chi phí Dự án',
    description: 'Gồm 2 sheet: Bảng lương chi tiết và Tổng hợp chi phí / lợi nhuận DA.',
    filenameHint: (m, code) => `BangLuong_DuAn_${code || 'MaDA'}_${m}.xlsx`,
    needsProject: true,
    icon: Building2,
    group: 'outsourced',
  },
];

const TEMPLATE_CARDS: Array<{
  type: TemplateType;
  title: string;
  fileName: string;
  description: string;
}> = [
  {
    type: 'office_attendance',
    title: 'Mẫu bảng công văn phòng',
    fileName: 'Mau_BangCong_VP.xlsx',
    description: 'File Excel chuẩn cột 31 ngày & OT dùng để import chấm công nội bộ.',
  },
  {
    type: 'outsourced_workers',
    title: 'Mẫu danh sách công nhân',
    fileName: 'Mau_DanhSach_CongNhan.xlsx',
    description: 'File chuẩn nhập hàng loạt hồ sơ lao động cung ứng & mã thẻ / chấm công.',
  },
  {
    type: 'partner_attendance',
    title: 'Mẫu công đối tác',
    fileName: 'Mau_CongDoiTac.xlsx',
    description: 'File mẫu bảng tổng hợp bảng công đối chiếu phục vụ đối chiếu chênh lệch.',
  },
];

export function ReportsPayslipsPage({
  month: globalMonth,
  roundingStep,
  companyInfo,
}: ReportsPayslipsPageProps): React.ReactElement {
  const toast = useToast();

  // Payslip generator state
  const [periodMonth, setPeriodMonth] = useState<string>(globalMonth);
  const [scope, setScope] = useState<AdvanceScope>('office');
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [reportProjectId, setReportProjectId] = useState<number | null>(null);
  const [exportAllMonthsAdvances, setExportAllMonthsAdvances] = useState(false);

  const [roster, setRoster] = useState<RosterItem[]>([]);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [searchText, setSearchText] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const [pageSize, setPageSize] = useState<PageSize>('A5');
  const [exportFormat, setExportFormat] = useState<ExportFormat>('pdf_merged');

  // Preview modal state
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewItems, setPreviewItems] = useState<PayslipViewData[]>([]);
  const [previewIds, setPreviewIds] = useState<number[]>([]);
  const [previewIndex, setPreviewIndex] = useState<number>(0);
  const [previewShowAll, setPreviewShowAll] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);

  // Export status state
  const [exportingPayslips, setExportingPayslips] = useState(false);
  const [busyReportKey, setBusyReportKey] = useState<string | null>(null);
  const [lastExport, setLastExport] = useState<LastExportBanner | null>(null);

  // Guard async loads against stale updates when switching period/scope/project
  const activeContextRef = useRef<string>('');
  const loadSeqRef = useRef<number>(0);
  const previewSeqRef = useRef<number>(0);

  // Sync local periodMonth whenever global topbar month changes
  useEffect(() => {
    setPeriodMonth(globalMonth);
  }, [globalMonth]);

  // Load company logo data URL safely for HTML preview (falls back to bundled HR Manager logo)
  useEffect(() => {
    let active = true;
    const logoPath = companyInfo?.logoPath ?? null;
    (async () => {
      try {
        if (logoPath) {
          const dataUrl = await window.hrApi.readLogoDataUrl(logoPath);
          if (active) setLogoDataUrl(dataUrl);
          return;
        }
        const res = await fetch(appLogoFull);
        const blob = await res.blob();
        const reader = new FileReader();
        reader.onload = () => {
          if (active && typeof reader.result === 'string') {
            setLogoDataUrl(reader.result);
          }
        };
        reader.onerror = () => {
          if (active) setLogoDataUrl(null);
        };
        reader.readAsDataURL(blob);
      } catch {
        if (active) setLogoDataUrl(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [companyInfo?.logoPath]);

  // Load projects list once
  const loadProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const list = await window.hrApi.listProjects({ status: 'all' });
      setProjects(list);
      if (list.length > 0) {
        const defaultId = list.find((p) => p.status === 'active')?.id ?? list[0].id;
        setSelectedProjectId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : defaultId,
        );
        setReportProjectId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : defaultId,
        );
      } else {
        setSelectedProjectId(null);
        setReportProjectId(null);
      }
    } catch (err) {
      toast.error(`Không thể tải danh sách dự án: ${getErrorMessage(err)}`);
    } finally {
      setLoadingProjects(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const contextKey =
    scope === 'office'
      ? `office:${periodMonth}`
      : `outsourced:${selectedProjectId ?? 'none'}:${periodMonth}`;

  const loadRoster = useCallback(async () => {
    activeContextRef.current = contextKey;
    const seq = ++loadSeqRef.current;

    if (scope === 'outsourced' && selectedProjectId === null) {
      setRoster([]);
      setSelectedIds(new Set());
      setLoadingRoster(false);
      return;
    }

    setLoadingRoster(true);
    try {
      let items: RosterItem[];
      if (scope === 'office') {
        const rows = await window.hrApi.getOfficePayroll(periodMonth);
        items = rows.map((r) => ({
          id: r.employee.id,
          code: r.employee.employeeCode,
          fullName: r.employee.fullName,
          subtitle: [r.employee.department, r.employee.position].filter(Boolean).join(' · ') || 'Văn phòng',
          netPay: r.result.netPay,
          statusLabel: r.isFromSnapshot ? 'Đã chốt' : 'Tạm tính',
          statusTone: r.isFromSnapshot ? 'success' : 'neutral',
          isFromSnapshot: r.isFromSnapshot,
        }));
      } else {
        const rows = await window.hrApi.getOutsourcedPayroll(selectedProjectId as number, periodMonth);
        items = rows.map((r) => ({
          id: r.worker.id,
          code: r.worker.workerCode,
          factoryCardCode: r.assignment.factoryCardCode,
          fullName: r.worker.fullName,
          subtitle:
            r.source === 'reconciliation'
              ? 'Số chốt đối chiếu đối tác'
              : 'Từ bảng chấm công dự án',
          netPay: r.result.netPay,
          statusLabel: r.isFromSnapshot ? 'Đã chốt' : 'Tạm tính',
          statusTone: r.isFromSnapshot ? 'success' : 'neutral',
          isFromSnapshot: r.isFromSnapshot,
        }));
      }

      if (activeContextRef.current !== contextKey || loadSeqRef.current !== seq) {
        return;
      }
      setRoster(items);
      // Pre-select all loaded staff by default so exporting a full batch is effortless
      setSelectedIds(new Set(items.map((item) => item.id)));
    } catch (err) {
      if (activeContextRef.current !== contextKey || loadSeqRef.current !== seq) {
        return;
      }
      setRoster([]);
      setSelectedIds(new Set());
      toast.error(`Không thể tải danh sách bảng lương: ${getErrorMessage(err)}`);
    } finally {
      if (activeContextRef.current === contextKey && loadSeqRef.current === seq) {
        setLoadingRoster(false);
      }
    }
  }, [contextKey, periodMonth, scope, selectedProjectId, toast]);

  useEffect(() => {
    setPreviewOpen(false);
    setLoadingPreview(false);
    setPreviewItems([]);
    setPreviewIds([]);
    void loadRoster();
  }, [loadRoster]);

  const filteredRoster = useMemo(() => {
    const q = normalizeSearch(searchText);
    if (!q) return roster;
    return roster.filter((item) => {
      const hay = normalizeSearch(
        `${item.code} ${item.factoryCardCode ?? ''} ${item.fullName} ${item.subtitle}`,
      );
      return hay.includes(q);
    });
  }, [roster, searchText]);

  const selectedList = useMemo(
    () => roster.filter((item) => selectedIds.has(item.id)),
    [roster, selectedIds],
  );

  const selectedNetTotal = useMemo(
    () => selectedList.reduce((sum, item) => sum + item.netPay, 0),
    [selectedList],
  );

  const allFilteredSelected =
    filteredRoster.length > 0 && filteredRoster.every((item) => selectedIds.has(item.id));

  const toggleItem = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of filteredRoster) next.add(item.id);
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const recordExportResult = useCallback(
    (res: ExportResult, label: string) => {
      if (res.cancelled) return;
      if (!res.ok) {
        toast.error(res.message ?? `Xuất ${label} thất bại.`);
        return;
      }
      const files = res.filePaths ?? [];
      const firstPath = files[0] ?? '';
      setLastExport({
        label,
        fileCount: files.length,
        primaryPath: firstPath,
        message: res.message,
      });
      toast.success(res.message ?? `Đã xuất ${label} thành công.`);
    },
    [toast],
  );

  const handleOpenExportDir = async (targetPath: string) => {
    try {
      const res = await window.hrApi.openExportDir(targetPath);
      if (!res.ok) {
        toast.error(res.message ?? 'Không thể mở thư mục kết quả.');
      }
    } catch (err) {
      toast.error(`Không thể mở thư mục kết quả: ${getErrorMessage(err)}`);
    }
  };

  const handleOpenPreview = async (specificIds?: number[]) => {
    const ids = specificIds ?? selectedList.map((i) => i.id);
    if (ids.length === 0) {
      toast.warning('Vui lòng tick chọn ít nhất 1 nhân sự để xem trước phiếu lương.');
      return;
    }
    if (scope === 'outsourced' && !selectedProjectId) {
      toast.warning('Vui lòng chọn dự án trước.');
      return;
    }

    const reqKey = contextKey;
    const seq = ++previewSeqRef.current;
    setLoadingPreview(true);
    try {
      const views = await window.hrApi.buildPayslipViews({
        scope,
        month: periodMonth,
        projectId: scope === 'outsourced' ? (selectedProjectId ?? undefined) : undefined,
        ids,
      });
      if (activeContextRef.current !== reqKey || previewSeqRef.current !== seq) return;
      if (views.length === 0) {
        toast.warning('Không có dữ liệu phiếu lương để hiển thị.');
        return;
      }
      setPreviewItems(views);
      setPreviewIds(ids);
      setPreviewIndex(0);
      setPreviewShowAll(false);
      setPreviewOpen(true);
    } catch (err) {
      if (activeContextRef.current !== reqKey || previewSeqRef.current !== seq) return;
      toast.error(`Không thể tạo bản xem trước phiếu lương: ${getErrorMessage(err)}`);
    } finally {
      if (activeContextRef.current === reqKey && previewSeqRef.current === seq) {
        setLoadingPreview(false);
      }
    }
  };

  const handleExportPayslips = async (overrideIds?: number[]) => {
    const ids = overrideIds ?? selectedList.map((i) => i.id);
    if (ids.length === 0) {
      toast.warning('Vui lòng tick chọn ít nhất 1 nhân sự để xuất phiếu lương.');
      return;
    }
    if (scope === 'outsourced' && !selectedProjectId) {
      toast.warning('Vui lòng chọn dự án trước khi xuất phiếu lương cung ứng.');
      return;
    }

    setExportingPayslips(true);
    try {
      const mode: 'merged' | 'separate' =
        exportFormat === 'pdf_separate' || exportFormat === 'excel_separate'
          ? 'separate'
          : 'merged';
      const payload = {
        scope,
        month: periodMonth,
        projectId: scope === 'outsourced' ? (selectedProjectId ?? undefined) : undefined,
        ids,
        mode,
        pageSize,
      };
      const isPdf = exportFormat === 'pdf_merged' || exportFormat === 'pdf_separate';
      const res = isPdf
        ? await window.hrApi.exportPayslipsPdf(payload)
        : await window.hrApi.exportPayslipsExcel(payload);
      const label = isPdf
        ? mode === 'merged'
          ? 'PDF phiếu lương gộp'
          : 'các file PDF phiếu lương'
        : mode === 'merged'
          ? 'Excel phiếu lương'
          : 'các file Excel phiếu lương';
      recordExportResult(res, label);
    } catch (err) {
      toast.error(`Lỗi khi xuất phiếu lương: ${getErrorMessage(err)}`);
    } finally {
      setExportingPayslips(false);
    }
  };

  const handleExportReport = async (card: ReportCardConfig) => {
    if (card.needsProject && !reportProjectId) {
      toast.warning('Vui lòng chọn một dự án trước khi xuất báo cáo này.');
      return;
    }
    const key = `report:${card.type}`;
    setBusyReportKey(key);
    try {
      const year = Number(periodMonth.slice(0, 4));
      const res = await window.hrApi.exportReportExcel({
        type: card.type,
        month: card.type === 'salary_advances' && exportAllMonthsAdvances ? undefined : periodMonth,
        year,
        projectId: card.needsProject ? (reportProjectId ?? undefined) : undefined,
      });
      recordExportResult(res, card.title);
    } catch (err) {
      toast.error(`Lỗi khi xuất ${card.title}: ${getErrorMessage(err)}`);
    } finally {
      setBusyReportKey(null);
    }
  };

  const handleDownloadTemplate = async (type: TemplateType, title: string) => {
    const key = `tpl:${type}`;
    setBusyReportKey(key);
    try {
      const res = await window.hrApi.downloadExcelTemplate(type);
      recordExportResult(res, title);
    } catch (err) {
      toast.error(`Lỗi khi tải ${title}: ${getErrorMessage(err)}`);
    } finally {
      setBusyReportKey(null);
    }
  };

  const previewHtml = useMemo(() => {
    if (!previewOpen || previewItems.length === 0) return '';
    const slice = previewShowAll ? previewItems : [previewItems[previewIndex] ?? previewItems[0]];
    return buildPreviewHtmlDocument(slice, pageSize, roundingStep, logoDataUrl, companyInfo);
  }, [previewOpen, previewItems, previewIndex, previewShowAll, pageSize, roundingStep, logoDataUrl, companyInfo]);

  const selectedProjectObj = projects.find((p) => p.id === selectedProjectId) ?? null;
  const reportProjectObj = projects.find((p) => p.id === reportProjectId) ?? null;
  const isPeriodOverridden = periodMonth !== globalMonth;

  return (
    <div className="mx-auto max-w-[1600px] space-y-6">
      {/* Completion banner with "Mở thư mục kết quả" */}
      {lastExport && lastExport.primaryPath && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#2B548E]/30 bg-[#EBF2FA] px-4 py-3 text-xs text-[#0F172A] shadow-sm">
          <div className="flex min-w-0 items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#2B548E]" />
            <div className="min-w-0">
              <span className="font-semibold text-[#1B365D]">
                Xuất thành công: {lastExport.label}
              </span>
              {lastExport.fileCount > 1 && (
                <span className="ml-1.5 text-[#526075]">({lastExport.fileCount} file)</span>
              )}
              <div className="mt-0.5 truncate font-mono text-[11px] text-[#526075]" title={lastExport.primaryPath}>
                {lastExport.primaryPath}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void handleOpenExportDir(lastExport.primaryPath)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Mở thư mục kết quả
            </button>
            <button
              type="button"
              onClick={() => setLastExport(null)}
              className="rounded-lg border border-[#2B548E]/25 bg-white px-2.5 py-1.5 text-xs font-medium text-[#526075] hover:text-[#0F172A]"
            >
              Ẩn
            </button>
          </div>
        </div>
      )}

      {/* ==================== SECTION 1: PAYSLIP GENERATOR ==================== */}
      <section className="rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#DCE3EE] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EBF2FA] text-[#1B365D]">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                Xuất phiếu lương hàng tháng (PDF / Excel)
              </h2>
              <p className="mt-0.5 text-xs text-[#526075]">
                Chọn kỳ lương, khối nhân sự, khổ giấy và định dạng xuất. Hỗ trợ xem trước trực tiếp trước khi xuất file.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadProjects();
              void loadRoster();
            }}
            disabled={loadingRoster}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F5F7FA] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#1B365D] ${loadingRoster ? 'animate-spin' : ''}`} />
            Tải lại danh sách
          </button>
        </div>

        <div className="space-y-5 p-5">
          {/* Controls row */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Period */}
            <div className="lg:col-span-3">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor="payslip-period-input"
                  className="text-xs font-semibold text-[#0F172A]"
                >
                  Kỳ lương
                </label>
                {isPeriodOverridden && (
                  <button
                    type="button"
                    onClick={() => setPeriodMonth(globalMonth)}
                    className="text-[11px] font-medium text-[#E85D1A] hover:underline"
                  >
                    Về kỳ {formatMonthVi(globalMonth)}
                  </button>
                )}
              </div>
              <input
                id="payslip-period-input"
                type="month"
                value={periodMonth}
                onChange={(e) => {
                  if (/^\d{4}-\d{2}$/.test(e.target.value)) {
                    setPeriodMonth(e.target.value);
                  }
                }}
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm font-medium text-[#1B365D] outline-none transition-colors focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>

            {/* Scope */}
            <div className="lg:col-span-4">
              <label className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                Khối nhân sự
              </label>
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] p-1">
                <button
                  type="button"
                  onClick={() => setScope('office')}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    scope === 'office'
                      ? 'bg-[#1B365D] text-white shadow-sm'
                      : 'text-[#526075] hover:text-[#0F172A]'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  Văn phòng
                </button>
                <button
                  type="button"
                  onClick={() => setScope('outsourced')}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    scope === 'outsourced'
                      ? 'bg-[#1B365D] text-white shadow-sm'
                      : 'text-[#526075] hover:text-[#0F172A]'
                  }`}
                >
                  <HardHat className="h-3.5 w-3.5" />
                  Nhân sự theo ca / dự án
                </button>
              </div>
            </div>

            {/* Project select when outsourced */}
            <div className="lg:col-span-3">
              <label
                htmlFor="payslip-project-select"
                className="mb-1.5 block text-xs font-semibold text-[#0F172A]"
              >
                Bộ phận / Dự án
              </label>
              <select
                id="payslip-project-select"
                disabled={scope !== 'outsourced' || loadingProjects}
                value={selectedProjectId ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedProjectId(val ? Number(val) : null);
                }}
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none transition-colors focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15 disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
              >
                {scope !== 'outsourced' ? (
                  <option value="">Không áp dụng (Khối VP)</option>
                ) : projects.length === 0 ? (
                  <option value="">Chưa có dự án nào</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Page size */}
            <div className="lg:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                Khổ giấy in
              </label>
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] p-1">
                {(['A5', 'A4'] as const).map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setPageSize(size)}
                    className={`rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
                      pageSize === size
                        ? 'bg-[#1B365D] text-white shadow-sm'
                        : 'text-[#526075] hover:text-[#0F172A]'
                    }`}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Export format picker */}
          <div>
            <div className="mb-2 text-xs font-semibold text-[#0F172A]">Định dạng xuất</div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
              {EXPORT_FORMAT_OPTIONS.map((opt) => {
                const active = exportFormat === opt.id;
                const Icon = opt.kind === 'pdf' ? FileText : FileSpreadsheet;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setExportFormat(opt.id)}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all ${
                      active
                        ? 'border-[#1B365D] bg-[#EBF2FA]/70 ring-1 ring-[#1B365D]/20'
                        : 'border-[#DCE3EE] bg-white hover:border-[#2B548E]/40 hover:bg-[#F5F7FA]'
                    }`}
                  >
                    <div
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        active
                          ? 'bg-[#1B365D] text-white'
                          : opt.kind === 'pdf'
                            ? 'bg-[#FFF1E8] text-[#E85D1A]'
                            : 'bg-[#EBF2FA] text-[#2B548E]'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#0F172A]">{opt.label}</div>
                      <div className="mt-0.5 truncate text-[11px] text-[#526075]" title={opt.desc}>
                        {opt.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Checklist toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative w-64 max-w-full">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#526075]" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Tìm mã NV, mã thẻ, họ tên..."
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white py-1.5 pr-3 pl-8 text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
                />
              </div>
              <button
                type="button"
                disabled={filteredRoster.length === 0 || allFilteredSelected}
                onClick={handleSelectAllFiltered}
                className="rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1B365D] transition-colors hover:bg-[#EBF2FA] disabled:opacity-50"
              >
                Chọn tất cả
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0}
                onClick={handleClearSelection}
                className="rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#526075] transition-colors hover:text-[#0F172A] disabled:opacity-50"
              >
                Bỏ chọn
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="text-[#526075]">
                Đã chọn:{' '}
                <strong className="tabular-nums text-[#1B365D]">
                  {selectedList.length}/{roster.length}
                </strong>{' '}
                nhân sự
              </span>
              <span className="hidden h-4 w-px bg-[#C5D0E0] sm:inline-block" />
              <span className="text-[#526075]">
                Tổng thực lĩnh:{' '}
                <strong className="tabular-nums text-[#0F172A]">
                  {formatVnd(selectedNetTotal)}
                </strong>
              </span>
            </div>
          </div>

          {/* Checklist Table */}
          {loadingRoster ? (
            <div className="flex h-40 items-center justify-center rounded-xl border border-[#DCE3EE] bg-white text-xs text-[#526075]">
              <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[#1B365D]" />
              Đang tải dữ liệu bảng lương kỳ Tháng {formatMonthVi(periodMonth)}...
            </div>
          ) : scope === 'outsourced' && !selectedProjectId ? (
            <EmptyState
              icon={<Building2 className="h-5 w-5" />}
              title="Chưa có dự án để xuất phiếu lương"
              description="Vui lòng tạo dự án ở mục Bộ phận / Dự án & Đơn giá trước khi xuất phiếu lương lao động cung ứng."
            />
          ) : roster.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title={`Chưa có dữ liệu bảng lương kỳ Tháng ${formatMonthVi(periodMonth)}`}
              description={
                scope === 'office'
                  ? 'Hãy thêm nhân sự văn phòng hoặc nạp dữ liệu mẫu trong Cài đặt & Sao lưu.'
                  : `Dự án ${selectedProjectObj?.name ?? ''} chưa có công nhân phân công trong kỳ này.`
              }
            />
          ) : filteredRoster.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" />}
              title="Không tìm thấy nhân sự phù hợp"
              description="Thử xóa từ khóa tìm kiếm để xem toàn bộ danh sách."
            />
          ) : (
            <div className="max-h-[340px] overflow-auto rounded-xl border border-[#DCE3EE]">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[#1B365D] text-white">
                  <tr>
                    <th className="w-10 px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={allFilteredSelected}
                        onChange={(e) => {
                          if (e.target.checked) handleSelectAllFiltered();
                          else {
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              for (const item of filteredRoster) next.delete(item.id);
                              return next;
                            });
                          }
                        }}
                        aria-label="Chọn tất cả nhân sự hiển thị"
                        className="h-3.5 w-3.5 cursor-pointer accent-[#E85D1A]"
                      />
                    </th>
                    <th className="px-3 py-2.5 text-left font-semibold">
                      {scope === 'office' ? 'Mã NV' : 'Mã CN / Mã thẻ'}
                    </th>
                    <th className="px-3 py-2.5 text-left font-semibold">Họ và tên</th>
                    <th className="px-3 py-2.5 text-left font-semibold">
                      {scope === 'office' ? 'Phòng ban / Chức vụ' : 'Nguồn dữ liệu'}
                    </th>
                    <th className="px-3 py-2.5 text-center font-semibold">Trạng thái kỳ</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Thực lĩnh</th>
                    <th className="w-24 px-3 py-2.5 text-center font-semibold">Xem thử</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF3EF] bg-white">
                  {filteredRoster.map((item) => {
                    const checked = selectedIds.has(item.id);
                    return (
                      <tr
                        key={item.id}
                        onClick={() => toggleItem(item.id)}
                        className={`cursor-pointer transition-colors ${
                          checked ? 'bg-[#EBF2FA]/45 hover:bg-[#EBF2FA]/70' : 'hover:bg-[#F5F7FA]'
                        }`}
                      >
                        <td
                          className="px-3 py-2 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleItem(item.id)}
                            aria-label={`Chọn ${item.fullName}`}
                            className="h-3.5 w-3.5 cursor-pointer accent-[#1B365D]"
                          />
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] font-semibold text-[#1B365D]">
                          <div>{item.code}</div>
                          {item.factoryCardCode && (
                            <div className="font-normal text-[#526075]">
                              Thẻ: {item.factoryCardCode}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 font-medium text-[#0F172A]">{item.fullName}</td>
                        <td className="px-3 py-2 text-[#526075]">{item.subtitle}</td>
                        <td className="px-3 py-2 text-center">
                          <StatusBadge label={item.statusLabel} tone={item.statusTone} />
                        </td>
                        <td className="tabular-nums px-3 py-2 text-right font-semibold text-[#1B365D]">
                          {formatVnd(item.netPay)}
                        </td>
                        <td
                          className="px-3 py-2 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={loadingPreview}
                            onClick={() => void handleOpenPreview([item.id])}
                            className="inline-flex items-center gap-1 rounded-md border border-[#DCE3EE] bg-white px-2 py-1 text-[11px] font-medium text-[#1B365D] transition-colors hover:border-[#1B365D]/40 hover:bg-[#EBF2FA] disabled:opacity-50"
                          >
                            <Eye className="h-3 w-3" />
                            Xem
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Action footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DCE3EE] pt-4">
            <div className="text-xs text-[#526075]">
              Khổ giấy: <strong className="text-[#0F172A]">{pageSize}</strong> · Quy tắc làm tròn:{' '}
              <strong className="tabular-nums text-[#0F172A]">{formatVnd(roundingStep)}</strong>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={selectedList.length === 0 || loadingPreview}
                onClick={() => void handleOpenPreview()}
                className="inline-flex items-center gap-2 rounded-lg border border-[#1B365D]/30 bg-white px-4 py-2 text-xs font-semibold text-[#1B365D] transition-colors hover:bg-[#EBF2FA] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Eye className="h-4 w-4" />
                {loadingPreview ? 'Đang tạo bản xem...' : 'Xem trước phiếu lương'}
              </button>
              <button
                type="button"
                disabled={selectedList.length === 0 || exportingPayslips}
                onClick={() => void handleExportPayslips()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#2B548E] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                {exportingPayslips
                  ? 'Đang xuất file...'
                  : `Xuất phiếu lương (${selectedList.length} người)`}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== SECTION 2: QUICK EXCEL REPORTS HUB ==================== */}
      <section className="rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3EE] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EBF2FA] text-[#2B548E]">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                Trung tâm Xuất báo cáo Excel nhanh
              </h2>
              <p className="mt-0.5 text-xs text-[#526075]">
                Xuất 1 chạm toàn bộ 7 báo cáo chuẩn công thức Excel <code className="rounded bg-[#F1F5F9] px-1">SUM</code> cho kỳ Tháng{' '}
                <strong className="text-[#0F172A]">{formatMonthVi(periodMonth)}</strong>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-[#526075]">
              <input
                type="checkbox"
                checked={exportAllMonthsAdvances}
                onChange={(e) => setExportAllMonthsAdvances(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#1B365D]"
              />
              Sổ tạm ứng: xuất tất cả kỳ
            </label>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-[#526075]">Dự án báo cáo:</span>
              <select
                value={reportProjectId ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  setReportProjectId(val ? Number(val) : null);
                }}
                disabled={projects.length === 0}
                className="min-w-[200px] rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
              >
                {projects.length === 0 ? (
                  <option value="">Chưa có dự án</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>
        </div>

        <div className="space-y-5 p-5">
          {/* 7 Report Cards */}
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {REPORT_CARDS.map((card) => {
              const Icon = card.icon;
              const isBusy = busyReportKey === `report:${card.type}`;
              const disabled = isBusy || (card.needsProject && !reportProjectId);
              const fileName = card.filenameHint(
                periodMonth,
                reportProjectObj?.code ?? 'MaDA',
                exportAllMonthsAdvances,
              );

              return (
                <div
                  key={card.type}
                  className="flex flex-col justify-between rounded-xl border border-[#DCE3EE] bg-[#F5F7FA]/60 p-4 transition-all hover:border-[#2B548E]/40 hover:bg-white"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EBF2FA] text-[#1B365D]">
                        <Icon className="h-4.5 w-4.5" />
                      </div>
                      <StatusBadge
                        label={card.group === 'office' ? 'Văn phòng' : card.needsProject ? 'Theo dự án' : 'Chung'}
                        tone={card.group === 'office' ? 'brand' : card.needsProject ? 'warning' : 'neutral'}
                      />
                    </div>
                    <h3 className="mt-3 text-sm font-bold text-[#0F172A]">{card.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#526075]">
                      {card.description}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#DCE3EE] pt-3">
                    <span
                      className="min-w-0 truncate font-mono text-[10.5px] text-[#526075]"
                      title={fileName}
                    >
                      {fileName}
                    </span>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => void handleExportReport(card)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#1B365D] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isBusy ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileDown className="h-3.5 w-3.5" />
                      )}
                      Xuất Excel
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 3 Blank Import Templates */}
          <div className="border-t border-[#DCE3EE] pt-5">
            <div className="mb-3 flex items-center gap-2">
              <ClipboardList className="h-4 w-4 text-[#1B365D]" />
              <h3 className="text-sm font-bold text-[#0F172A]">
                Tải file Excel mẫu trống để Import
              </h3>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {TEMPLATE_CARDS.map((tpl) => {
                const isBusy = busyReportKey === `tpl:${tpl.type}`;
                return (
                  <div
                    key={tpl.type}
                    className="flex flex-col justify-between rounded-xl border border-dashed border-[#C5D0E0] bg-white p-3.5"
                  >
                    <div>
                      <div className="text-xs font-bold text-[#0F172A]">{tpl.title}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#1B365D]">
                        {tpl.fileName}
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#526075]">
                        {tpl.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDownloadTemplate(tpl.type, tpl.title)}
                      className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] px-3 py-1.5 text-xs font-semibold text-[#1B365D] transition-colors hover:border-[#1B365D]/40 hover:bg-[#EBF2FA] disabled:opacity-50"
                    >
                      {isBusy ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Tải file mẫu
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ==================== LIVE HTML PREVIEW MODAL ==================== */}
      <Modal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        size="xl"
        title={`Xem trước phiếu lương — Tháng ${formatMonthVi(periodMonth)} (${pageSize})`}
        subtitle={
          previewShowAll
            ? `Đang hiển thị tất cả ${previewItems.length} phiếu lương`
            : `Phiếu ${previewIndex + 1} / ${previewItems.length}: ${previewItems[previewIndex]?.fullName ?? ''}`
        }
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {previewItems.length > 1 && (
                <>
                  <button
                    type="button"
                    disabled={previewShowAll || previewIndex <= 0}
                    onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F5F7FA] disabled:opacity-45"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Trước
                  </button>
                  <button
                    type="button"
                    disabled={previewShowAll || previewIndex >= previewItems.length - 1}
                    onClick={() =>
                      setPreviewIndex((i) => Math.min(previewItems.length - 1, i + 1))
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F5F7FA] disabled:opacity-45"
                  >
                    Sau
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewShowAll((prev) => !prev)}
                    className="rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1B365D] hover:bg-[#EBF2FA]"
                  >
                    {previewShowAll ? 'Xem từng phiếu' : `Xem tất cả (${previewItems.length})`}
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={exportingPayslips}
                onClick={async () => {
                  await handleExportPayslips(previewIds.length > 0 ? previewIds : undefined);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" />
                {exportingPayslips ? 'Đang xuất...' : 'Xuất ngay'}
              </button>
            </div>
          </div>
        }
      >
        <div className="overflow-hidden rounded-lg border border-[#C5D0E0] bg-[#E9EFEA]">
          <iframe
            title="Xem trước phiếu lương"
            srcDoc={previewHtml}
            sandbox=""
            className="h-[62vh] w-full border-0 bg-[#E9EFEA]"
          />
        </div>
      </Modal>
    </div>
  );
}
