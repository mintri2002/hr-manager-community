import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Download,
  FileSpreadsheet,
  HardHat,
  History,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Upload,
} from 'lucide-react';
import type {
  EmployeeStatus,
  NightMode,
  OutsourcedCalcMode,
  OutsourcedWorker,
  Project,
  ProjectRateConfig,
  WorkerColumnMapping,
  WorkerImportPreview,
  WorkerProjectAssignment,
} from '../../shared/types';
import {
  Drawer,
  EmptyState,
  KpiCard,
  Modal,
  StatusBadge,
  useToast,
} from '../components/ui';
import { formatDateVi, formatVnd, getErrorMessage } from '../lib/format';

const STATUS_META: Record<
  EmployeeStatus,
  { label: string; tone: 'success' | 'warning' | 'neutral' }
> = {
  active: { label: 'Đang làm', tone: 'success' },
  probation: { label: 'Thử việc', tone: 'warning' },
  inactive: { label: 'Đã nghỉ', tone: 'neutral' },
};

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function prevDayIso(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() - 1);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

interface OverrideDraft {
  enabled: boolean;
  calcMode: OutsourcedCalcMode;
  hoursPerShift: number;
  workerDayRate: string;
  nightMode: NightMode;
  workerNightRate: string;
  nightMarkupPercent: string;
  nightExtraAllowance: string;
  otRateNormal: string;
  otRateWeekend: string;
  otRateHoliday: string;
  defaultDeduction: string;
}

function createEmptyOverride(base?: ProjectRateConfig): OverrideDraft {
  return {
    enabled: false,
    calcMode: base?.calcMode ?? 'hourly',
    hoursPerShift: base?.hoursPerShift ?? 8,
    workerDayRate: '',
    nightMode: base?.nightMode ?? 'percent_markup',
    workerNightRate: '',
    nightMarkupPercent: '',
    nightExtraAllowance: '',
    otRateNormal: '',
    otRateWeekend: '',
    otRateHoliday: '',
    defaultDeduction: '',
  };
}

function overrideToDraft(
  override: Partial<ProjectRateConfig> | null | undefined,
  base?: ProjectRateConfig,
): OverrideDraft {
  if (!override || Object.keys(override).length === 0) return createEmptyOverride(base);
  return {
    enabled: true,
    calcMode: override.calcMode ?? base?.calcMode ?? 'hourly',
    hoursPerShift: override.hoursPerShift ?? base?.hoursPerShift ?? 8,
    workerDayRate: override.workerDayRate !== undefined ? String(override.workerDayRate) : '',
    nightMode: override.nightMode ?? base?.nightMode ?? 'percent_markup',
    workerNightRate:
      override.workerNightRate !== undefined ? String(override.workerNightRate) : '',
    nightMarkupPercent:
      override.nightMarkupPercent !== undefined ? String(override.nightMarkupPercent) : '',
    nightExtraAllowance:
      override.nightExtraAllowance !== undefined ? String(override.nightExtraAllowance) : '',
    otRateNormal: override.otRateNormal !== undefined ? String(override.otRateNormal) : '',
    otRateWeekend: override.otRateWeekend !== undefined ? String(override.otRateWeekend) : '',
    otRateHoliday: override.otRateHoliday !== undefined ? String(override.otRateHoliday) : '',
    defaultDeduction:
      override.defaultDeduction !== undefined ? String(override.defaultDeduction) : '',
  };
}

function parseOptionalVnd(raw: string): { ok: true; value?: number } | { ok: false } {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return { ok: true, value: undefined };
  const digits = cleaned.replace(/[.,]/g, '');
  if (!/^\d+$/.test(digits)) return { ok: false };
  const num = Number(digits);
  return Number.isFinite(num) ? { ok: true, value: num } : { ok: false };
}

function parseOptionalDecimal(raw: string): { ok: true; value?: number } | { ok: false } {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return { ok: true, value: undefined };
  if (!/^\d+(?:[.,]\d+)?$/.test(cleaned)) return { ok: false };
  const num = Number(cleaned.replace(',', '.'));
  return Number.isFinite(num) ? { ok: true, value: num } : { ok: false };
}

function buildOverridePayload(
  draft: OverrideDraft,
): { ok: true; value: Partial<ProjectRateConfig> | null } | { ok: false; error: string } {
  if (!draft.enabled) return { ok: true, value: null };
  const dayRate = parseOptionalVnd(draft.workerDayRate);
  if (!dayRate.ok) return { ok: false, error: 'Đơn giá ngày ghi đè không hợp lệ.' };
  const nightRate = parseOptionalVnd(draft.workerNightRate);
  if (!nightRate.ok) return { ok: false, error: 'Đơn giá đêm ghi đè không hợp lệ.' };
  const markup = parseOptionalDecimal(draft.nightMarkupPercent);
  if (!markup.ok) return { ok: false, error: '% phụ cấp đêm ghi đè không hợp lệ.' };
  const nightExtra = parseOptionalVnd(draft.nightExtraAllowance);
  if (!nightExtra.ok) return { ok: false, error: 'Phụ cấp ca đêm ghi đè không hợp lệ.' };
  const ot1 = parseOptionalDecimal(draft.otRateNormal);
  const ot2 = parseOptionalDecimal(draft.otRateWeekend);
  const ot3 = parseOptionalDecimal(draft.otRateHoliday);
  if (!ot1.ok || !ot2.ok || !ot3.ok) {
    return { ok: false, error: 'Hệ số OT ghi đè không hợp lệ (vd: 1.5 hoặc 2,0).' };
  }
  const ded = parseOptionalVnd(draft.defaultDeduction);
  if (!ded.ok) return { ok: false, error: 'Khấu trừ riêng ghi đè không hợp lệ.' };

  const out: Partial<ProjectRateConfig> = {};
  if (dayRate.value !== undefined) out.workerDayRate = Math.max(0, dayRate.value);
  if (nightRate.value !== undefined) {
    out.nightMode = 'fixed_rate';
    out.workerNightRate = Math.max(0, nightRate.value);
  }
  if (markup.value !== undefined) {
    out.nightMode = 'percent_markup';
    out.nightMarkupPercent = Math.max(0, markup.value);
  }
  if (nightExtra.value !== undefined) out.nightExtraAllowance = Math.max(0, nightExtra.value);
  if (ot1.value !== undefined) out.otRateNormal = Math.max(0, ot1.value);
  if (ot2.value !== undefined) out.otRateWeekend = Math.max(0, ot2.value);
  if (ot3.value !== undefined) out.otRateHoliday = Math.max(0, ot3.value);
  if (ded.value !== undefined) out.defaultDeduction = Math.max(0, ded.value);

  return { ok: true, value: Object.keys(out).length > 0 ? out : null };
}

interface WorkerFormState {
  id?: number;
  workerCode: string;
  fullName: string;
  phone: string;
  citizenId: string;
  bankAccount: string;
  bankName: string;
  status: EmployeeStatus;
  note: string;
  // Assignment fields
  assignmentId?: number;
  assignmentStatus: 'active' | 'ended';
  projectId: number | '';
  factoryCardCode: string;
  startDate: string;
  endDate: string;
  override: OverrideDraft;
}

function RateOverrideFields({
  draft,
  onChange,
  baseRate,
}: {
  draft: OverrideDraft;
  onChange: (next: OverrideDraft) => void;
  baseRate?: ProjectRateConfig;
}): React.ReactElement {
  return (
    <div className="rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-3.5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold text-[#0F172A]">
            Ghi đè đơn giá cá nhân (tùy chọn)
          </div>
          <div className="text-[11px] text-[#526075]">
            Để trống từng ô để kế thừa đơn giá của dự án. Dùng cho tổ trưởng / thợ lành nghề.
          </div>
        </div>
        <label className="relative inline-flex cursor-pointer items-center">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => onChange({ ...draft, enabled: e.target.checked })}
            className="peer sr-only"
          />
          <div className="h-5 w-9 rounded-full bg-[#CBD5E1] transition-colors peer-checked:bg-[#1B365D] after:absolute after:top-0.5 after:left-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all peer-checked:after:translate-x-4" />
        </label>
      </div>

      {draft.enabled && (
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#526075]">
              Đơn giá ngày (₫)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={draft.workerDayRate}
              placeholder={baseRate ? String(baseRate.workerDayRate) : 'Kế thừa DA'}
              onChange={(e) =>
                onChange({ ...draft, workerDayRate: e.target.value.replace(/[^\d.,]/g, '') })
              }
              className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#526075]">
              Giá đêm cố định (₫)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={draft.workerNightRate}
              placeholder="Kế thừa DA"
              onChange={(e) =>
                onChange({
                  ...draft,
                  workerNightRate: e.target.value.replace(/[^\d.,]/g, ''),
                  nightMarkupPercent: e.target.value ? '' : draft.nightMarkupPercent,
                })
              }
              className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#526075]">
              % PC đêm
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={draft.nightMarkupPercent}
              placeholder={baseRate ? `${baseRate.nightMarkupPercent}%` : 'Kế thừa DA'}
              onChange={(e) =>
                onChange({
                  ...draft,
                  nightMarkupPercent: e.target.value.replace(/[^\d.,]/g, ''),
                  workerNightRate: e.target.value ? '' : draft.workerNightRate,
                })
              }
              className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#526075]">
              PC đêm thêm / ca
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={draft.nightExtraAllowance}
              placeholder={baseRate ? String(baseRate.nightExtraAllowance) : 'Kế thừa DA'}
              onChange={(e) =>
                onChange({ ...draft, nightExtraAllowance: e.target.value.replace(/[^\d.,]/g, '') })
              }
              className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#526075]">
              HS OT thường
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={draft.otRateNormal}
              placeholder={baseRate ? String(baseRate.otRateNormal) : '1.5'}
              onChange={(e) =>
                onChange({ ...draft, otRateNormal: e.target.value.replace(/[^\d.,]/g, '') })
              }
              className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#526075]">
              HS OT đêm/CN
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={draft.otRateWeekend}
              placeholder={baseRate ? String(baseRate.otRateWeekend) : '2.0'}
              onChange={(e) =>
                onChange({ ...draft, otRateWeekend: e.target.value.replace(/[^\d.,]/g, '') })
              }
              className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#526075]">
              HS OT Lễ
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={draft.otRateHoliday}
              placeholder={baseRate ? String(baseRate.otRateHoliday) : '3.0'}
              onChange={(e) =>
                onChange({ ...draft, otRateHoliday: e.target.value.replace(/[^\d.,]/g, '') })
              }
              className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#526075]">
              Khấu trừ riêng (₫)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={draft.defaultDeduction}
              placeholder={baseRate ? String(baseRate.defaultDeduction) : 'Kế thừa DA'}
              onChange={(e) =>
                onChange({ ...draft, defaultDeduction: e.target.value.replace(/[^\d.,]/g, '') })
              }
              className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
            />
          </div>
        </div>
      )}
    </div>
  );
}

const WORKER_MAPPING_FIELDS: Array<{
  key: keyof Omit<WorkerColumnMapping, 'sheetName' | 'headerRow'>;
  label: string;
  required?: boolean;
}> = [
  { key: 'fullNameCol', label: 'Họ tên công nhân', required: true },
  { key: 'factoryCardCodeCol', label: 'Mã thẻ / Chấm công (khuyến nghị)' },
  { key: 'workerCodeCol', label: 'Mã nhân sự' },
  { key: 'phoneCol', label: 'Số điện thoại' },
  { key: 'citizenIdCol', label: 'CCCD / CMND' },
  { key: 'bankAccountCol', label: 'STK ngân hàng' },
  { key: 'bankNameCol', label: 'Tên ngân hàng' },
  { key: 'startDateCol', label: 'Ngày vào dự án' },
  { key: 'noteCol', label: 'Ghi chú' },
];

export function OutsourcedWorkersPage(): React.ReactElement {
  const toast = useToast();

  const [projects, setProjects] = useState<Project[]>([]);
  const [workers, setWorkers] = useState<OutsourcedWorker[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [projectFilter, setProjectFilter] = useState<number | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<EmployeeStatus | 'all'>('all');
  const [search, setSearch] = useState('');

  // Create/Edit Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<WorkerFormState>({
    workerCode: '',
    fullName: '',
    phone: '',
    citizenId: '',
    bankAccount: '',
    bankName: '',
    status: 'active',
    note: '',
    assignmentStatus: 'active',
    projectId: '',
    factoryCardCode: '',
    startDate: todayIso(),
    endDate: '',
    override: createEmptyOverride(),
  });

  // Transfer Modal
  const [transferWorkerTarget, setTransferWorkerTarget] = useState<OutsourcedWorker | null>(null);
  const [transferToProjectId, setTransferToProjectId] = useState<number | ''>('');
  const [transferStartDate, setTransferStartDate] = useState(todayIso());
  const [transferEndDate, setTransferEndDate] = useState(prevDayIso(todayIso()));
  const [transferCardCode, setTransferCardCode] = useState('');
  const [transferOverride, setTransferOverride] = useState<OverrideDraft>(createEmptyOverride());
  const [transferring, setTransferring] = useState(false);

  // History Modal
  const [historyWorker, setHistoryWorker] = useState<OutsourcedWorker | null>(null);
  const [historyRows, setHistoryRows] = useState<WorkerProjectAssignment[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Import Excel Column Mapping Wizard
  const [importOpen, setImportOpen] = useState(false);
  const [importProjectId, setImportProjectId] = useState<number | ''>('');
  const [importPreview, setImportPreview] = useState<WorkerImportPreview | null>(null);
  const [importMapping, setImportMapping] = useState<WorkerColumnMapping | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importing, setImporting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [projList, workerList] = await Promise.all([
        window.hrApi.listProjects({ status: 'all' }),
        window.hrApi.listOutsourcedWorkers({ status: 'all' }),
      ]);
      setProjects(projList);
      setWorkers(workerList);
      setImportProjectId((prev) => (prev !== '' ? prev : (projList[0]?.id ?? '')));
    } catch (err) {
      toast.error(`Không thể tải danh sách lao động cung ứng: ${getErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const projectById = useMemo(() => {
    const map = new Map<number, Project>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const filteredWorkers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workers.filter((w) => {
      if (statusFilter !== 'all' && w.status !== statusFilter) return false;
      if (projectFilter !== 'all' && w.currentAssignment?.projectId !== projectFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        w.workerCode,
        w.fullName,
        w.phone,
        w.citizenId,
        w.currentAssignment?.factoryCardCode ?? '',
        w.currentAssignment?.projectName ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [workers, statusFilter, projectFilter, search]);

  const stats = useMemo(() => {
    let active = 0;
    let probation = 0;
    let inactive = 0;
    for (const w of workers) {
      if (w.status === 'active') active += 1;
      else if (w.status === 'probation') probation += 1;
      else inactive += 1;
    }
    return { total: workers.length, active, probation, inactive };
  }, [workers]);

  const openCreateWorker = () => {
    const defaultProjId =
      projectFilter !== 'all' ? projectFilter : (projects.find((p) => p.status === 'active')?.id ?? projects[0]?.id ?? '');
    const baseRate = typeof defaultProjId === 'number' ? projectById.get(defaultProjId)?.rateConfig : undefined;
    setForm({
      workerCode: `CN${String(workers.length + 1).padStart(4, '0')}`,
      fullName: '',
      phone: '',
      citizenId: '',
      bankAccount: '',
      bankName: '',
      status: 'active',
      note: '',
      assignmentStatus: 'active',
      projectId: defaultProjId,
      factoryCardCode: '',
      startDate: todayIso(),
      endDate: '',
      override: createEmptyOverride(baseRate),
    });
    setDrawerOpen(true);
  };

  const openEditWorker = (w: OutsourcedWorker) => {
    const assign = w.currentAssignment;
    const baseRate = assign ? projectById.get(assign.projectId)?.rateConfig : undefined;
    setForm({
      id: w.id,
      workerCode: w.workerCode,
      fullName: w.fullName,
      phone: w.phone,
      citizenId: w.citizenId,
      bankAccount: w.bankAccount,
      bankName: w.bankName,
      status: w.status,
      note: w.note,
      assignmentId: assign?.id,
      assignmentStatus: assign?.status ?? 'active',
      projectId: assign?.projectId ?? '',
      factoryCardCode: assign?.factoryCardCode ?? '',
      startDate: assign?.startDate ?? todayIso(),
      endDate: assign?.endDate ?? '',
      override: overrideToDraft(assign?.overrideRates, baseRate),
    });
    setDrawerOpen(true);
  };

  const handleSaveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.workerCode.trim() || !form.fullName.trim()) {
      toast.warning('Vui lòng nhập Mã NV và Họ tên công nhân.');
      return;
    }
    if (form.projectId === '') {
      toast.warning('Vui lòng chọn dự án phân công.');
      return;
    }
    const overrideResult = buildOverridePayload(form.override);
    if (!overrideResult.ok) {
      toast.warning(overrideResult.error);
      return;
    }
    const overridePayload = overrideResult.value;
    setSaving(true);
    let workerSavedId: number | undefined = form.id;
    try {
      const saved = await window.hrApi.saveOutsourcedWorker({
        id: form.id,
        workerCode: form.workerCode.trim(),
        fullName: form.fullName.trim(),
        phone: form.phone.trim(),
        citizenId: form.citizenId.trim(),
        bankAccount: form.bankAccount.trim(),
        bankName: form.bankName.trim(),
        status: form.status,
        note: form.note.trim(),
        ...(form.id === undefined
          ? {
              currentAssignment: {
                id: 0,
                workerId: 0,
                projectId: form.projectId,
                factoryCardCode: form.factoryCardCode.trim(),
                startDate: form.startDate || todayIso(),
                endDate: form.endDate.trim() || null,
                status: 'active' as const,
                overrideRates: overridePayload,
              },
            }
          : {}),
      });
      workerSavedId = saved.id;

      if (form.id !== undefined) {
        try {
          await window.hrApi.saveWorkerAssignment({
            id: form.assignmentId,
            workerId: saved.id,
            projectId: form.projectId,
            factoryCardCode: form.factoryCardCode.trim(),
            startDate: form.startDate || todayIso(),
            endDate: form.endDate.trim() || null,
            status: form.assignmentStatus,
            overrideRates: overridePayload,
          });
        } catch (assignErr) {
          toast.error(
            `Đã lưu thông tin cá nhân nhưng lỗi khi lưu phân công dự án: ${getErrorMessage(assignErr)}. Vui lòng kiểm tra lại phân công của công nhân.`,
          );
          await loadData();
          return;
        }
      }

      setDrawerOpen(false);
      toast.success(form.id ? 'Đã cập nhật hồ sơ công nhân.' : 'Đã thêm công nhân mới.');
      await loadData();
    } catch (err) {
      if (workerSavedId !== undefined && form.id === undefined) {
        setForm((f) => ({ ...f, id: workerSavedId }));
      }
      toast.error(`Không thể lưu công nhân: ${getErrorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const openTransferModal = (w: OutsourcedWorker) => {
    if (!w.currentAssignment) {
      toast.warning('Công nhân chưa có phân công dự án hiện tại.');
      return;
    }
    const otherProj = projects.find((p) => p.id !== w.currentAssignment?.projectId && p.status === 'active')
      ?? projects.find((p) => p.id !== w.currentAssignment?.projectId);
    const today = todayIso();
    setTransferWorkerTarget(w);
    setTransferToProjectId(otherProj?.id ?? '');
    setTransferStartDate(today);
    setTransferEndDate(prevDayIso(today));
    setTransferCardCode('');
    setTransferOverride(createEmptyOverride(otherProj?.rateConfig));
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferWorkerTarget?.currentAssignment) return;
    if (transferToProjectId === '') {
      toast.warning('Vui lòng chọn dự án chuyển đến.');
      return;
    }
    if (transferToProjectId === transferWorkerTarget.currentAssignment.projectId) {
      toast.warning('Dự án chuyển đến phải khác dự án hiện tại.');
      return;
    }
    if (!transferCardCode.trim()) {
      toast.warning('Vui lòng nhập mã thẻ / chấm công mới.');
      return;
    }
    if (!transferStartDate) {
      toast.warning('Vui lòng chọn ngày bắt đầu dự án mới.');
      return;
    }
    if (
      transferEndDate &&
      transferEndDate < transferWorkerTarget.currentAssignment.startDate
    ) {
      toast.warning(
        `Ngày kết thúc dự án cũ không được sớm hơn ngày bắt đầu phân công cũ (${formatDateVi(transferWorkerTarget.currentAssignment.startDate)}).`,
      );
      return;
    }
    const overrideResult = buildOverridePayload(transferOverride);
    if (!overrideResult.ok) {
      toast.warning(overrideResult.error);
      return;
    }
    setTransferring(true);
    try {
      await window.hrApi.transferWorker({
        workerId: transferWorkerTarget.id,
        fromAssignmentId: transferWorkerTarget.currentAssignment.id,
        endDate: transferEndDate,
        toProjectId: transferToProjectId,
        factoryCardCode: transferCardCode.trim(),
        startDate: transferStartDate,
        overrideRates: overrideResult.value,
      });
      toast.success(
        `Đã điều chuyển ${transferWorkerTarget.fullName} sang dự án mới. Mã thẻ & lịch sử cũ vẫn được giữ nguyên.`,
      );
      setTransferWorkerTarget(null);
      await loadData();
    } catch (err) {
      toast.error(`Không thể điều chuyển dự án: ${getErrorMessage(err)}`);
    } finally {
      setTransferring(false);
    }
  };

  const openHistoryModal = async (w: OutsourcedWorker) => {
    setHistoryWorker(w);
    setHistoryLoading(true);
    try {
      const list = await window.hrApi.listWorkerAssignments({ workerId: w.id });
      setHistoryRows(list);
    } catch (err) {
      toast.error(`Không thể tải lịch sử phân công: ${getErrorMessage(err)}`);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      const res = await window.hrApi.downloadExcelTemplate('outsourced_workers');
      if (res.cancelled) return;
      if (res.ok) toast.success('Đã tải file mẫu Mau_DanhSach_CongNhan.xlsx.');
      else toast.error(res.message ?? 'Không thể tải file mẫu.');
    } catch (err) {
      toast.error(`Lỗi tải file mẫu: ${getErrorMessage(err)}`);
    }
  };

  const openImportWizard = () => {
    const defaultProjId =
      projectFilter !== 'all' ? projectFilter : (projects[0]?.id ?? '');
    setImportProjectId(defaultProjId);
    setImportPreview(null);
    setImportMapping(null);
    setImportOpen(true);
  };

  const handlePickImportFile = async () => {
    setImportLoading(true);
    try {
      const preview = await window.hrApi.previewOutsourcedWorkersExcel(undefined, undefined, true);
      if (!preview) return;
      setImportPreview(preview);
      setImportMapping({ ...preview.suggestedMapping });
    } catch (err) {
      toast.error(`Không thể đọc file Excel: ${getErrorMessage(err)}`);
    } finally {
      setImportLoading(false);
    }
  };

  const handleRefreshImportPreview = async (
    override: Partial<WorkerColumnMapping>,
    autoDetect = false,
  ) => {
    if (!importPreview || !importMapping) return;
    // When sheet or header row changes, auto-detect fresh without carrying stale column letters
    const nextMapping: Partial<WorkerColumnMapping> = autoDetect
      ? {
          sheetName: override.sheetName ?? importMapping.sheetName,
          headerRow: override.headerRow ?? importMapping.headerRow,
        }
      : { ...importMapping, ...override };
    if (!autoDetect) {
      setImportMapping(nextMapping as WorkerColumnMapping);
    }
    setImportLoading(true);
    try {
      const updated = await window.hrApi.previewOutsourcedWorkersExcel(
        importPreview.filePath,
        nextMapping,
        autoDetect,
      );
      if (updated) {
        setImportPreview(updated);
        if (autoDetect) {
          setImportMapping({ ...updated.suggestedMapping });
        }
      }
    } catch (err) {
      toast.error(`Không thể phân tích lại file Excel: ${getErrorMessage(err)}`);
    } finally {
      setImportLoading(false);
    }
  };

  const handleApplyImport = async () => {
    if (!importPreview || !importMapping) return;
    if (importProjectId === '') {
      toast.warning('Vui lòng chọn dự án tiếp nhận công nhân.');
      return;
    }
    if (!importMapping.fullNameCol) {
      toast.warning('Vui lòng ghép cột “Họ tên công nhân”.');
      return;
    }
    setImporting(true);
    try {
      const res = await window.hrApi.applyOutsourcedWorkersExcel({
        projectId: importProjectId,
        filePath: importPreview.filePath,
        mapping: importMapping,
      });
      toast.success(
        `Đã import ${res.imported} công nhân (thêm mới: ${res.created}, cập nhật: ${res.updated}).`,
      );
      if (res.warnings.length > 0) {
        toast.warning(res.warnings[0]);
      }
      setImportOpen(false);
      await loadData();
    } catch (err) {
      toast.error(`Lỗi import danh sách công nhân: ${getErrorMessage(err)}`);
    } finally {
      setImporting(false);
    }
  };

  const selectedFormProjectRate =
    typeof form.projectId === 'number' ? projectById.get(form.projectId)?.rateConfig : undefined;
  const transferTargetRate =
    typeof transferToProjectId === 'number'
      ? projectById.get(transferToProjectId)?.rateConfig
      : undefined;

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#0F172A]">Danh sách lao động cung ứng</h2>
          <p className="text-xs text-[#526075]">
            Quản lý hồ sơ công nhân, mã thẻ / chấm công, ghi đè đơn giá cá nhân và lịch sử điều chuyển dự án không mất dữ liệu cũ.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadTemplate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F5F7FA]"
          >
            <Download className="h-3.5 w-3.5 text-[#1B365D]" />
            Tải file mẫu
          </button>
          <button
            type="button"
            onClick={openImportWizard}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B365D]/30 bg-[#EBF2FA] px-3 py-2 text-xs font-semibold text-[#1B365D] transition-colors hover:bg-[#1B365D] hover:text-white"
          >
            <Upload className="h-3.5 w-3.5" />
            Import Excel
          </button>
          <button
            type="button"
            onClick={openCreateWorker}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E]"
          >
            <Plus className="h-4 w-4" />
            Thêm công nhân
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Tổng lao động"
          value={stats.total}
          icon={<HardHat className="h-4 w-4" />}
          accent="green"
        />
        <KpiCard label="Đang làm việc" value={stats.active} accent="green" />
        <KpiCard label="Thử việc" value={stats.probation} accent="amber" />
        <KpiCard label="Đã nghỉ" value={stats.inactive} accent="neutral" />
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#DCE3EE] bg-white p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#526075]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo Họ tên, Mã NV, Mã thẻ / Chấm công, SĐT..."
            className="w-full rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] py-2 pr-3 pl-9 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:bg-white focus:ring-2 focus:ring-[#1B365D]/15"
          />
        </div>
        <select
          value={projectFilter === 'all' ? 'all' : String(projectFilter)}
          onChange={(e) =>
            setProjectFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
          }
          className="rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D]"
        >
          <option value="all">Tất cả dự án</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as EmployeeStatus | 'all')}
          className="rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D]"
        >
          <option value="all">Tất cả trạng thái</option>
          <option value="active">Đang làm</option>
          <option value="probation">Thử việc</option>
          <option value="inactive">Đã nghỉ</option>
        </select>
        <button
          type="button"
          onClick={() => void loadData()}
          className="rounded-lg border border-[#DCE3EE] bg-white p-2 text-[#526075] hover:bg-[#F5F7FA] hover:text-[#0F172A]"
          title="Tải lại danh sách"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Data Table */}
      <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        {loading && workers.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-[#526075]">
            <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
            Đang tải danh sách công nhân...
          </div>
        ) : filteredWorkers.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<HardHat className="h-5 w-5" />}
              title="Không tìm thấy công nhân phù hợp"
              description="Thử thay đổi bộ lọc, thêm công nhân mới hoặc import nhanh từ file Excel."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] border-collapse text-left text-sm">
              <thead className="border-b border-[#DCE3EE] bg-[#F5F7FA] text-xs font-semibold text-[#526075]">
                <tr>
                  <th className="px-3.5 py-3">Mã NV</th>
                  <th className="px-3.5 py-3">Mã thẻ NM</th>
                  <th className="px-3.5 py-3">Họ tên</th>
                  <th className="px-3.5 py-3">Dự án hiện tại</th>
                  <th className="px-3.5 py-3">Ngày vào</th>
                  <th className="px-3.5 py-3">SĐT</th>
                  <th className="px-3.5 py-3">Đơn giá</th>
                  <th className="px-3.5 py-3">Trạng thái</th>
                  <th className="px-3.5 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EE]">
                {filteredWorkers.map((w) => {
                  const assign = w.currentAssignment;
                  const hasOverride =
                    Boolean(assign?.overrideRates) &&
                    Object.keys(assign?.overrideRates ?? {}).length > 0;
                  const statusMeta = STATUS_META[w.status];
                  return (
                    <tr key={w.id} className="transition-colors hover:bg-[#F5F7FA]">
                      <td className="px-3.5 py-2.5 font-mono text-xs font-semibold text-[#1B365D]">
                        {w.workerCode}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono text-xs font-semibold text-[#0F172A]">
                        {assign?.factoryCardCode || '—'}
                      </td>
                      <td className="px-3.5 py-2.5 font-medium text-[#0F172A]">
                        {w.fullName}
                        {w.citizenId && (
                          <div className="text-[11px] font-normal text-[#526075]">
                            CCCD: {w.citizenId}
                          </div>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5">
                        {assign ? (
                          <div>
                            <div className="text-xs font-semibold text-[#0F172A]">
                              {assign.projectName ?? projectById.get(assign.projectId)?.name ?? `DA #${assign.projectId}`}
                            </div>
                            <div className="text-[11px] text-[#526075]">
                              {assign.projectCode ?? projectById.get(assign.projectId)?.code ?? ''}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-[#526075]">Chưa phân công</span>
                        )}
                      </td>
                      <td className="tabular-nums px-3.5 py-2.5 text-xs text-[#0F172A]">
                        {assign?.startDate ? formatDateVi(assign.startDate) : '—'}
                      </td>
                      <td className="tabular-nums px-3.5 py-2.5 text-xs text-[#526075]">
                        {w.phone || '—'}
                      </td>
                      <td className="px-3.5 py-2.5">
                        {hasOverride ? (
                          <StatusBadge label="Ghi đè riêng" tone="warning" />
                        ) : (
                          <StatusBadge label="Theo dự án" tone="neutral" />
                        )}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                      </td>
                      <td className="px-3.5 py-2.5">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEditWorker(w)}
                            title="Sửa hồ sơ"
                            className="rounded-lg p-1.5 text-[#526075] hover:bg-[#EBF2FA] hover:text-[#1B365D]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openTransferModal(w)}
                            title="Điều chuyển dự án"
                            disabled={!assign}
                            className="rounded-lg p-1.5 text-[#526075] hover:bg-[#FFF1E8] hover:text-[#E85D1A] disabled:opacity-40"
                          >
                            <ArrowRightLeft className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void openHistoryModal(w)}
                            title="Lịch sử phân công"
                            className="rounded-lg p-1.5 text-[#526075] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
                          >
                            <History className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Worker Drawer */}
      <Drawer
        open={drawerOpen}
        title={form.id ? `Chỉnh sửa công nhân: ${form.fullName}` : 'Thêm lao động cung ứng'}
        subtitle="Mỗi công nhân gắn với dự án qua một mã thẻ / chấm công riêng và có thể ghi đè đơn giá cá nhân."
        onClose={() => setDrawerOpen(false)}
        widthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="submit"
              form="worker-form"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Đang lưu...' : 'Lưu công nhân'}
            </button>
          </>
        }
      >
        <form id="worker-form" onSubmit={handleSaveWorker} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Mã nhân sự <span className="text-[#C2410C]">*</span>
              </label>
              <input
                type="text"
                required
                value={form.workerCode}
                onChange={(e) => setForm((f) => ({ ...f, workerCode: e.target.value }))}
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 font-mono text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Họ và tên <span className="text-[#C2410C]">*</span>
              </label>
              <input
                type="text"
                required
                value={form.fullName}
                onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">Số điện thoại</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">CCCD / CMND</label>
              <input
                type="text"
                value={form.citizenId}
                onChange={(e) => setForm((f) => ({ ...f, citizenId: e.target.value }))}
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">Trạng thái</label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm((f) => ({ ...f, status: e.target.value as EmployeeStatus }))
                }
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              >
                <option value="active">Đang làm</option>
                <option value="probation">Thử việc</option>
                <option value="inactive">Đã nghỉ</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Số tài khoản ngân hàng
              </label>
              <input
                type="text"
                value={form.bankAccount}
                onChange={(e) => setForm((f) => ({ ...f, bankAccount: e.target.value }))}
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 font-mono text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">Tên ngân hàng</label>
              <input
                type="text"
                value={form.bankName}
                onChange={(e) => setForm((f) => ({ ...f, bankName: e.target.value }))}
                placeholder="VD: Vietcombank, BIDV, MB..."
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
          </div>

          <div className="border-t border-[#DCE3EE] pt-4">
            <h4 className="mb-2.5 text-xs font-bold tracking-wide text-[#1B365D] uppercase">
              Phân công dự án hiện tại
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  Dự án <span className="text-[#C2410C]">*</span>
                </label>
                <select
                  required
                  value={form.projectId === '' ? '' : String(form.projectId)}
                  disabled={form.id !== undefined && Boolean(form.assignmentId)}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      projectId: e.target.value ? Number(e.target.value) : '',
                    }))
                  }
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                >
                  <option value="">-- Chọn dự án --</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
                {form.id !== undefined && form.assignmentId && (
                  <p className="mt-1 text-[11px] text-[#526075]">
                    Để đổi dự án giữ nguyên lịch sử, vui lòng dùng nút “Điều chuyển dự án”.
                  </p>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  Mã thẻ / Chấm công
                </label>
                <input
                  type="text"
                  value={form.factoryCardCode}
                  onChange={(e) => setForm((f) => ({ ...f, factoryCardCode: e.target.value }))}
                  placeholder="Dùng đối chiếu file Excel đối tác"
                  className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 font-mono text-sm outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  Ngày bắt đầu
                </label>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))}
                  className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  Ngày kết thúc (tùy chọn)
                </label>
                <input
                  type="date"
                  value={form.endDate}
                  onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))}
                  className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
                />
              </div>
            </div>
          </div>

          <RateOverrideFields
            draft={form.override}
            onChange={(next) => setForm((f) => ({ ...f, override: next }))}
            baseRate={selectedFormProjectRate}
          />

          <div>
            <label className="mb-1 block text-xs font-medium text-[#526075]">Ghi chú</label>
            <textarea
              rows={2}
              value={form.note}
              onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
            />
          </div>
        </form>
      </Drawer>

      {/* Transfer Project Modal */}
      <Modal
        open={Boolean(transferWorkerTarget)}
        title="Điều chuyển dự án công nhân"
        subtitle={
          transferWorkerTarget
            ? `${transferWorkerTarget.workerCode} — ${transferWorkerTarget.fullName}`
            : ''
        }
        onClose={() => setTransferWorkerTarget(null)}
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setTransferWorkerTarget(null)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="submit"
              form="transfer-form"
              disabled={transferring}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E85D1A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#CF4F13] disabled:opacity-60"
            >
              <ArrowRightLeft className="h-4 w-4" />
              {transferring ? 'Đang điều chuyển...' : 'Xác nhận điều chuyển'}
            </button>
          </>
        }
      >
        {transferWorkerTarget?.currentAssignment && (
          <form id="transfer-form" onSubmit={handleTransferSubmit} className="space-y-4">
            <div className="rounded-xl border border-[#2B548E]/25 bg-[#EBF2FA] p-3 text-xs text-[#0F172A]">
              <div className="font-semibold text-[#1B365D]">
                Dự án hiện tại:{' '}
                {transferWorkerTarget.currentAssignment.projectName ??
                  projectById.get(transferWorkerTarget.currentAssignment.projectId)?.name}
              </div>
              <div className="mt-0.5 text-[#526075]">
                Mã thẻ cũ: <strong className="font-mono text-[#0F172A]">{transferWorkerTarget.currentAssignment.factoryCardCode || '—'}</strong> · Từ ngày{' '}
                {formatDateVi(transferWorkerTarget.currentAssignment.startDate)}. Toàn bộ mã thẻ cũ, bảng công, tạm ứng và xét chuyên cần của dự án cũ sẽ được giữ nguyên độc lập.
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  Ngày kết thúc dự án cũ <span className="text-[#C2410C]">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={transferEndDate}
                  onChange={(e) => setTransferEndDate(e.target.value)}
                  className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  Ngày bắt đầu dự án mới <span className="text-[#C2410C]">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={transferStartDate}
                  onChange={(e) => {
                    setTransferStartDate(e.target.value);
                    if (e.target.value) {
                      setTransferEndDate(prevDayIso(e.target.value));
                    }
                  }}
                  className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  Dự án chuyển đến <span className="text-[#C2410C]">*</span>
                </label>
                <select
                  required
                  value={transferToProjectId === '' ? '' : String(transferToProjectId)}
                  onChange={(e) =>
                    setTransferToProjectId(e.target.value ? Number(e.target.value) : '')
                  }
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
                >
                  <option value="">-- Chọn dự án mới --</option>
                  {projects
                    .filter((p) => p.id !== transferWorkerTarget.currentAssignment?.projectId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  Mã thẻ / Chấm công mới <span className="text-[#C2410C]">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={transferCardCode}
                  onChange={(e) => setTransferCardCode(e.target.value)}
                  placeholder="VD: CARD-B02"
                  className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 font-mono text-sm outline-none focus:border-[#1B365D]"
                />
              </div>
            </div>

            <RateOverrideFields
              draft={transferOverride}
              onChange={setTransferOverride}
              baseRate={transferTargetRate}
            />
          </form>
        )}
      </Modal>

      {/* Assignment History Modal */}
      <Modal
        open={Boolean(historyWorker)}
        title="Lịch sử phân công & điều chuyển dự án"
        subtitle={historyWorker ? `${historyWorker.workerCode} — ${historyWorker.fullName}` : ''}
        onClose={() => setHistoryWorker(null)}
        size="lg"
      >
        {historyLoading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-[#526075]">
            <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
            Đang tải lịch sử...
          </div>
        ) : historyRows.length === 0 ? (
          <EmptyState title="Chưa có lịch sử phân công" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-[#DCE3EE] bg-[#F5F7FA] font-semibold text-[#526075]">
                <tr>
                  <th className="px-3 py-2.5">Dự án</th>
                  <th className="px-3 py-2.5">Mã thẻ NM</th>
                  <th className="px-3 py-2.5">Từ ngày</th>
                  <th className="px-3 py-2.5">Đến ngày</th>
                  <th className="px-3 py-2.5">Đơn giá riêng</th>
                  <th className="px-3 py-2.5">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EE]">
                {historyRows.map((row) => (
                  <tr key={row.id}>
                    <td className="px-3 py-2.5 font-medium text-[#0F172A]">
                      {row.projectCode} — {row.projectName}
                    </td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-[#1B365D]">
                      {row.factoryCardCode || '—'}
                    </td>
                    <td className="tabular-nums px-3 py-2.5">{formatDateVi(row.startDate)}</td>
                    <td className="tabular-nums px-3 py-2.5">
                      {row.endDate ? formatDateVi(row.endDate) : 'Hiện tại'}
                    </td>
                    <td className="px-3 py-2.5">
                      {row.overrideRates && Object.keys(row.overrideRates).length > 0 ? (
                        <span className="tabular-nums text-[#B45309]">
                          {row.overrideRates.workerDayRate !== undefined
                            ? `Ngày: ${formatVnd(row.overrideRates.workerDayRate)}`
                            : 'Có ghi đè'}
                        </span>
                      ) : (
                        <span className="text-[#526075]">Theo dự án</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge
                        label={row.status === 'active' ? 'Đang làm' : 'Đã kết thúc'}
                        tone={row.status === 'active' ? 'success' : 'neutral'}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* Import Excel Workers Column-Mapping Wizard */}
      <Modal
        open={importOpen}
        title="Import danh sách công nhân từ Excel"
        subtitle="Chọn dự án tiếp nhận, tải file Excel và ghép cột dữ liệu trước khi lưu."
        onClose={() => setImportOpen(false)}
        size="xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={!importPreview || !importMapping || importing || importLoading}
              onClick={() => void handleApplyImport()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
            >
              <Upload className="h-4 w-4" />
              {importing
                ? 'Đang import...'
                : `Import ${importPreview?.rows.length ?? 0} công nhân`}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Dự án tiếp nhận danh sách <span className="text-[#C2410C]">*</span>
              </label>
              <select
                value={importProjectId === '' ? '' : String(importProjectId)}
                onChange={(e) =>
                  setImportProjectId(e.target.value ? Number(e.target.value) : '')
                }
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              >
                <option value="">-- Chọn dự án --</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handlePickImportFile()}
                disabled={importLoading}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#1B365D]/30 bg-[#EBF2FA] px-3 py-2 text-sm font-semibold text-[#1B365D] hover:bg-[#1B365D] hover:text-white disabled:opacity-60"
              >
                <FileSpreadsheet className="h-4 w-4" />
                {importLoading ? 'Đang đọc...' : importPreview ? 'Chọn file khác' : 'Chọn file Excel'}
              </button>
            </div>
          </div>

          {!importPreview || !importMapping ? (
            <div className="rounded-xl border border-dashed border-[#C5D0E0] bg-[#F5F7FA] px-6 py-8 text-center">
              <p className="text-sm font-medium text-[#0F172A]">
                Chưa chọn file Excel danh sách công nhân
              </p>
              <p className="mt-1 text-xs text-[#526075]">
                Hỗ trợ file `.xlsx` hoặc `.xls`. Bạn có thể tải mẫu chuẩn{' '}
                <button
                  type="button"
                  onClick={() => void handleDownloadTemplate()}
                  className="font-semibold text-[#1B365D] underline"
                >
                  Mau_DanhSach_CongNhan.xlsx
                </button>{' '}
                để điền nhanh.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-3 text-xs">
                <div className="min-w-0 flex-1 truncate font-medium text-[#0F172A]">
                  File: {importPreview.filePath}
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-[#526075]">Sheet:</label>
                  <select
                    value={importMapping.sheetName}
                    onChange={(e) =>
                      void handleRefreshImportPreview(
                        { sheetName: e.target.value, headerRow: 1 },
                        true,
                      )
                    }
                    className="rounded-lg border border-[#DCE3EE] bg-white px-2 py-1 text-xs outline-none focus:border-[#1B365D]"
                  >
                    {importPreview.sheets.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="text-[#526075]">Dòng tiêu đề:</label>
                  <input
                    type="number"
                    min="1"
                    value={importMapping.headerRow}
                    onChange={(e) =>
                      setImportMapping((m) =>
                        m ? { ...m, headerRow: Math.max(1, Number(e.target.value) || 1) } : m,
                      )
                    }
                    className="tabular-nums w-16 rounded-lg border border-[#DCE3EE] bg-white px-2 py-1 text-right text-xs outline-none focus:border-[#1B365D]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void handleRefreshImportPreview({ headerRow: importMapping.headerRow }, true)
                    }
                    className="rounded-lg border border-[#DCE3EE] bg-white px-2 py-1 font-semibold text-[#1B365D] hover:bg-[#EBF2FA]"
                  >
                    Đọc lại
                  </button>
                </div>
              </div>

              {importPreview.warnings.length > 0 && (
                <div className="flex items-start gap-2 rounded-xl border border-[#B45309]/25 bg-[#FEF6E6] p-3 text-xs text-[#92400E]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                  <ul className="list-disc space-y-0.5 pl-4">
                    {importPreview.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <h4 className="mb-2 text-xs font-bold text-[#0F172A] uppercase">
                  Ghép cột dữ liệu
                </h4>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {WORKER_MAPPING_FIELDS.map((field) => (
                    <div key={field.key}>
                      <label className="mb-1 block text-[11px] font-medium text-[#526075]">
                        {field.label}{' '}
                        {field.required && <span className="text-[#C2410C]">*</span>}
                      </label>
                      <select
                        value={importMapping[field.key] ?? ''}
                        onChange={(e) =>
                          void handleRefreshImportPreview({
                            [field.key]: e.target.value || null,
                          })
                        }
                        className="w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#1B365D]"
                      >
                        <option value="">-- Không ghép --</option>
                        {importPreview.headers.map((h) => (
                          <option key={h.col} value={h.col}>
                            Cột {h.col}: {h.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-bold text-[#0F172A] uppercase">
                    Xem trước dữ liệu ({importPreview.rows.length} dòng)
                  </span>
                  {importPreview.rows.length > 10 && (
                    <span className="text-[#526075]">Hiển thị 10 dòng đầu</span>
                  )}
                </div>
                <div className="max-h-56 overflow-auto rounded-lg border border-[#DCE3EE]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 border-b border-[#DCE3EE] bg-[#F5F7FA] font-semibold text-[#526075]">
                      <tr>
                        <th className="px-2.5 py-2">Dòng</th>
                        <th className="px-2.5 py-2">Mã NV</th>
                        <th className="px-2.5 py-2">Mã thẻ NM</th>
                        <th className="px-2.5 py-2">Họ tên</th>
                        <th className="px-2.5 py-2">SĐT</th>
                        <th className="px-2.5 py-2">CCCD</th>
                        <th className="px-2.5 py-2">Ngày vào</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE3EE]">
                      {importPreview.rows.slice(0, 10).map((row) => (
                        <tr key={row.rowIndex}>
                          <td className="tabular-nums px-2.5 py-1.5 text-[#526075]">
                            {row.rowIndex}
                          </td>
                          <td className="px-2.5 py-1.5 font-mono">{row.workerCode || '(Tự tạo)'}</td>
                          <td className="px-2.5 py-1.5 font-mono font-semibold text-[#1B365D]">
                            {row.factoryCardCode || '—'}
                          </td>
                          <td className="px-2.5 py-1.5 font-medium">{row.fullName || '—'}</td>
                          <td className="px-2.5 py-1.5">{row.phone || '—'}</td>
                          <td className="px-2.5 py-1.5">{row.citizenId || '—'}</td>
                          <td className="px-2.5 py-1.5">{row.startDate || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
