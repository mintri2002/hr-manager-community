import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calculator,
  Factory,
  Info,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  NightMode,
  OutsourcedAttendanceMode,
  OutsourcedCalcMode,
  Project,
  ProjectAllowance,
  ProjectAllowanceType,
  ProjectRateConfig,
  ProjectStatus,
} from '../../shared/types';
import {
  EmptyState,
  Modal,
  MoneyInput,
  StatusBadge,
  useToast,
} from '../components/ui';
import { formatNumberVi, formatVnd, getErrorMessage } from '../lib/format';

const PROJECT_STATUS_META: Record<
  ProjectStatus,
  { label: string; tone: 'success' | 'warning' | 'neutral' }
> = {
  active: { label: 'Đang chạy', tone: 'success' },
  paused: { label: 'Tạm dừng', tone: 'warning' },
  ended: { label: 'Kết thúc', tone: 'neutral' },
};

const ALLOWANCE_TYPE_LABELS: Record<ProjectAllowanceType, string> = {
  per_work_day: 'Theo ngày công / ca',
  fixed_monthly: 'Cố định tháng',
  attendance_bonus: 'Chuyên cần (ngưỡng ngày)',
};

type ProjectFormState = {
  id?: number;
  code: string;
  name: string;
  partnerContact: string;
  defaultAttendanceMode: OutsourcedAttendanceMode;
  status: ProjectStatus;
  note: string;
};

type NullableRateStrings = {
  partnerDayRate: string;
  partnerNightRate: string;
  partnerOtRateNormal: string;
  partnerOtRateWeekend: string;
  partnerOtRateHoliday: string;
};

function createEmptyProjectForm(count: number): ProjectFormState {
  return {
    code: `DA${String(count + 1).padStart(3, '0')}`,
    name: '',
    partnerContact: '',
    defaultAttendanceMode: 'summary',
    status: 'active',
    note: '',
  };
}

function defaultRateConfig(projectId: number): ProjectRateConfig {
  return {
    projectId,
    calcMode: 'hourly',
    hoursPerShift: 8,
    workerDayRate: 0,
    nightMode: 'percent_markup',
    workerNightRate: 0,
    nightMarkupPercent: 30,
    nightExtraAllowance: 0,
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
  };
}

function nullableNumberToInput(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  return String(value);
}

function parseNullableNumberInput(
  raw: string,
  allowDecimal: boolean,
): { ok: true; value: number | null } | { ok: false } {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return { ok: true, value: null };
  if (allowDecimal) {
    if (!/^\d+(?:[.,]\d+)?$/.test(cleaned)) return { ok: false };
    const normalized = cleaned.replace(',', '.');
    const num = Number(normalized);
    return Number.isFinite(num) ? { ok: true, value: num } : { ok: false };
  }
  const digits = cleaned.replace(/[.,]/g, '');
  if (!/^\d+$/.test(digits)) return { ok: false };
  const num = Number(digits);
  return Number.isFinite(num) ? { ok: true, value: num } : { ok: false };
}

function makeAllowanceId(): string {
  return `alw_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function ProjectsPage(): React.ReactElement {
  const toast = useToast();

  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | 'all'>('all');
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);

  // Project create/edit modal
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [projectForm, setProjectForm] = useState<ProjectFormState>(() => createEmptyProjectForm(0));
  const [savingProject, setSavingProject] = useState(false);

  // Rate config draft for selected project
  const [rateDraft, setRateDraft] = useState<ProjectRateConfig | null>(null);
  const [partnerInputs, setPartnerInputs] = useState<NullableRateStrings>({
    partnerDayRate: '',
    partnerNightRate: '',
    partnerOtRateNormal: '',
    partnerOtRateWeekend: '',
    partnerOtRateHoliday: '',
  });
  const [savingRates, setSavingRates] = useState(false);

  const loadProjects = useCallback(
    async (keepSelectedId?: number | null) => {
      setLoading(true);
      try {
        const list = await window.hrApi.listProjects({ status: 'all' });
        setProjects(list);
        setSelectedProjectId((prev) => {
          const target = keepSelectedId !== undefined ? keepSelectedId : prev;
          if (target !== null && list.some((p) => p.id === target)) return target;
          return list[0]?.id ?? null;
        });
      } catch (err) {
        toast.error(`Không thể tải danh sách dự án: ${getErrorMessage(err)}`);
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  const initializedProjectIdRef = React.useRef<number | null>(null);

  useEffect(() => {
    if (!selectedProject) {
      initializedProjectIdRef.current = null;
      setRateDraft(null);
      return;
    }
    if (initializedProjectIdRef.current === selectedProject.id) {
      return;
    }
    initializedProjectIdRef.current = selectedProject.id;
    const cfg = selectedProject.rateConfig
      ? {
          ...selectedProject.rateConfig,
          allowances: (selectedProject.rateConfig.allowances ?? []).map((a) => ({ ...a })),
        }
      : defaultRateConfig(selectedProject.id);
    setRateDraft(cfg);
    setPartnerInputs({
      partnerDayRate: nullableNumberToInput(cfg.partnerDayRate),
      partnerNightRate: nullableNumberToInput(cfg.partnerNightRate),
      partnerOtRateNormal: nullableNumberToInput(cfg.partnerOtRateNormal),
      partnerOtRateWeekend: nullableNumberToInput(cfg.partnerOtRateWeekend),
      partnerOtRateHoliday: nullableNumberToInput(cfg.partnerOtRateHoliday),
    });
  }, [selectedProject]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return [p.code, p.name, p.partnerContact, p.note].join(' ').toLowerCase().includes(q);
    });
  }, [projects, statusFilter, search]);

  const openCreateProject = () => {
    setProjectForm(createEmptyProjectForm(projects.length));
    setProjectModalOpen(true);
  };

  const openEditProject = (proj: Project) => {
    setProjectForm({
      id: proj.id,
      code: proj.code,
      name: proj.name,
      partnerContact: proj.partnerContact,
      defaultAttendanceMode: proj.defaultAttendanceMode,
      status: proj.status,
      note: proj.note,
    });
    setProjectModalOpen(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectForm.code.trim() || !projectForm.name.trim()) {
      toast.warning('Vui lòng nhập đầy đủ Mã dự án và Tên nhà máy / dự án.');
      return;
    }
    setSavingProject(true);
    try {
      const existing = projectForm.id ? projects.find((p) => p.id === projectForm.id) : undefined;
      const saved = await window.hrApi.saveProject({
        id: projectForm.id,
        code: projectForm.code.trim(),
        name: projectForm.name.trim(),
        partnerContact: projectForm.partnerContact.trim(),
        defaultAttendanceMode: projectForm.defaultAttendanceMode,
        status: projectForm.status,
        partnerColumnMapJson: existing?.partnerColumnMapJson ?? null,
        note: projectForm.note.trim(),
      });
      setProjectModalOpen(false);
      toast.success(projectForm.id ? 'Đã cập nhật thông tin dự án.' : 'Đã thêm dự án mới.');
      if (projectForm.id !== undefined) {
        // Update metadata in-place so any unsaved rate-config edits are preserved
        setProjects((prev) =>
          prev.map((p) => (p.id === saved.id ? { ...p, ...saved, rateConfig: p.rateConfig ?? saved.rateConfig } : p)),
        );
      } else {
        await loadProjects(saved.id);
      }
    } catch (err) {
      toast.error(`Không thể lưu dự án: ${getErrorMessage(err)}`);
    } finally {
      setSavingProject(false);
    }
  };

  const updateRateField = <K extends keyof ProjectRateConfig>(
    key: K,
    value: ProjectRateConfig[K],
  ) => {
    setRateDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const addAllowance = () => {
    setRateDraft((prev) => {
      if (!prev) return prev;
      const next: ProjectAllowance = {
        id: makeAllowanceId(),
        name: '',
        type: 'per_work_day',
        amount: 0,
      };
      return { ...prev, allowances: [...prev.allowances, next] };
    });
  };

  const updateAllowance = (id: string, patch: Partial<ProjectAllowance>) => {
    setRateDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        allowances: prev.allowances.map((a) => (a.id === id ? { ...a, ...patch } : a)),
      };
    });
  };

  const removeAllowance = (id: string) => {
    setRateDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, allowances: prev.allowances.filter((a) => a.id !== id) };
    });
  };

  const handleSaveRates = async () => {
    if (!rateDraft || !selectedProject) return;

    if (rateDraft.calcMode === 'shift' && (!Number.isFinite(rateDraft.hoursPerShift) || rateDraft.hoursPerShift <= 0)) {
      toast.warning('Số giờ chuẩn / ca phải lớn hơn 0.');
      return;
    }
    if (rateDraft.workerDayRate < 0) {
      toast.warning('Đơn giá ngày không được âm.');
      return;
    }
    if (rateDraft.nightExtraAllowance < 0) {
      toast.warning('Phụ cấp ca đêm cố định thêm không được âm.');
      return;
    }
    if (rateDraft.defaultDeduction < 0) {
      toast.warning('Khấu trừ mặc định dự án không được âm.');
      return;
    }

    for (const alw of rateDraft.allowances) {
      if (!alw.name.trim()) {
        toast.warning('Vui lòng nhập tên cho tất cả dòng phụ cấp hoặc xóa dòng trống.');
        return;
      }
      if (alw.amount < 0) {
        toast.warning(`Số tiền phụ cấp "${alw.name}" không được âm.`);
        return;
      }
      if (alw.type === 'attendance_bonus' && (alw.minDays === undefined || alw.minDays < 0)) {
        toast.warning(`Ngưỡng ngày tối thiểu của phụ cấp chuyên cần "${alw.name}" phải >= 0.`);
        return;
      }
    }

    // Critical invariant: blank partner billing rates MUST persist as null, never 0.
    // Malformed strings (e.g. "1.2.3") must fail validation instead of turning into null.
    const parsedDay = parseNullableNumberInput(partnerInputs.partnerDayRate, false);
    const parsedNight = parseNullableNumberInput(partnerInputs.partnerNightRate, false);
    const parsedOt1 = parseNullableNumberInput(partnerInputs.partnerOtRateNormal, true);
    const parsedOt2 = parseNullableNumberInput(partnerInputs.partnerOtRateWeekend, true);
    const parsedOt3 = parseNullableNumberInput(partnerInputs.partnerOtRateHoliday, true);

    if (!parsedDay.ok) {
      toast.warning('Giá thu đối tác ngày không hợp lệ. Vui lòng nhập số nguyên dương hoặc để trống.');
      return;
    }
    if (!parsedNight.ok) {
      toast.warning('Giá thu đối tác đêm không hợp lệ. Vui lòng nhập số nguyên dương hoặc để trống.');
      return;
    }
    if (!parsedOt1.ok || !parsedOt2.ok || !parsedOt3.ok) {
      toast.warning('Hệ số OT thu đối tác không hợp lệ (vd: 1.5 hoặc 2,0).');
      return;
    }

    const partnerDayRate = parsedDay.value;
    const partnerNightRate = parsedNight.value;
    const partnerOtRateNormal = parsedOt1.value;
    const partnerOtRateWeekend = parsedOt2.value;
    const partnerOtRateHoliday = parsedOt3.value;

    if (
      (partnerDayRate !== null && partnerDayRate < 0) ||
      (partnerNightRate !== null && partnerNightRate < 0) ||
      (partnerOtRateNormal !== null && partnerOtRateNormal < 0) ||
      (partnerOtRateWeekend !== null && partnerOtRateWeekend < 0) ||
      (partnerOtRateHoliday !== null && partnerOtRateHoliday < 0)
    ) {
      toast.warning('Đơn giá và hệ số thu đối tác không được âm.');
      return;
    }

    const payload: ProjectRateConfig = {
      ...rateDraft,
      projectId: selectedProject.id,
      hoursPerShift: rateDraft.hoursPerShift > 0 ? rateDraft.hoursPerShift : 8,
      defaultDeduction: Math.max(0, rateDraft.defaultDeduction || 0),
      nightExtraAllowance: Math.max(0, rateDraft.nightExtraAllowance || 0),
      partnerDayRate,
      partnerNightRate,
      partnerOtRateNormal,
      partnerOtRateWeekend,
      partnerOtRateHoliday,
      allowances: rateDraft.allowances.map((a) => ({
        id: a.id || makeAllowanceId(),
        name: a.name.trim(),
        type: a.type,
        amount: Math.max(0, a.amount || 0),
        ...(a.type === 'attendance_bonus' ? { minDays: Math.max(0, a.minDays ?? 0) } : {}),
      })),
    };

    setSavingRates(true);
    try {
      const saved = await window.hrApi.saveProjectRates(payload);
      setProjects((prev) =>
        prev.map((p) => (p.id === selectedProject.id ? { ...p, rateConfig: saved } : p)),
      );
      setRateDraft({
        ...saved,
        allowances: (saved.allowances ?? []).map((a) => ({ ...a })),
      });
      setPartnerInputs({
        partnerDayRate: nullableNumberToInput(saved.partnerDayRate),
        partnerNightRate: nullableNumberToInput(saved.partnerNightRate),
        partnerOtRateNormal: nullableNumberToInput(saved.partnerOtRateNormal),
        partnerOtRateWeekend: nullableNumberToInput(saved.partnerOtRateWeekend),
        partnerOtRateHoliday: nullableNumberToInput(saved.partnerOtRateHoliday),
      });
      toast.success(`Đã lưu cấu hình đơn giá cho dự án ${selectedProject.name}.`);
    } catch (err) {
      toast.error(`Không thể lưu cấu hình đơn giá: ${getErrorMessage(err)}`);
    } finally {
      setSavingRates(false);
    }
  };

  // Live previews
  const ratePreview = useMemo(() => {
    if (!rateDraft) return null;
    const baseHourRate =
      rateDraft.calcMode === 'hourly'
        ? rateDraft.workerDayRate
        : rateDraft.hoursPerShift > 0
          ? rateDraft.workerDayRate / rateDraft.hoursPerShift
          : 0;
    const nightUnit =
      rateDraft.nightMode === 'fixed_rate'
        ? rateDraft.workerNightRate
        : rateDraft.workerDayRate * (1 + (rateDraft.nightMarkupPercent || 0) / 100);
    return {
      unitLabel: rateDraft.calcMode === 'hourly' ? 'giờ' : 'ca',
      baseHourRate,
      nightUnit,
      ot1: baseHourRate * (rateDraft.otRateNormal || 0),
      ot2: baseHourRate * (rateDraft.otRateWeekend || 0),
      ot3: baseHourRate * (rateDraft.otRateHoliday || 0),
    };
  }, [rateDraft]);

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#0F172A]">Dự án &amp; Cấu hình đơn giá</h2>
          <p className="text-xs text-[#526075]">
            Quản lý danh sách bộ phận / đối tác, đơn giá trả công nhân (theo giờ/ca), hệ số OT, phụ cấp và đơn giá thu đối tác tùy chọn.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadProjects()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Tải lại
          </button>
          <button
            type="button"
            onClick={openCreateProject}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2B548E]"
          >
            <Plus className="h-4 w-4" />
            Thêm dự án
          </button>
        </div>
      </div>

      {/* Main Split View */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Project List */}
        <div className="flex flex-col rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)] lg:col-span-4">
          <div className="border-b border-[#DCE3EE] p-3.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#526075]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm mã dự án, tên nhà máy, liên hệ..."
                className="w-full rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] py-2 pr-3 pl-9 text-sm text-[#0F172A] outline-none transition-colors focus:border-[#1B365D] focus:bg-white focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `Tất cả (${projects.length})` },
                  { id: 'active', label: 'Đang chạy' },
                  { id: 'paused', label: 'Tạm dừng' },
                  { id: 'ended', label: 'Kết thúc' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                    statusFilter === tab.id
                      ? 'border-[#1B365D] bg-[#1B365D] text-white'
                      : 'border-[#DCE3EE] bg-white text-[#526075] hover:bg-[#F5F7FA]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-[calc(100vh-270px)] flex-1 divide-y divide-[#DCE3EE] overflow-y-auto">
            {loading && projects.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-[#526075]">
                <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
                Đang tải dự án...
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  icon={<Factory className="h-5 w-5" />}
                  title="Chưa có dự án nào phù hợp"
                  description="Nhấn “Thêm dự án” để tạo bộ phận / đối tác đầu tiên và thiết lập đơn giá."
                />
              </div>
            ) : (
              filteredProjects.map((proj) => {
                const isSelected = proj.id === selectedProjectId;
                const statusMeta = PROJECT_STATUS_META[proj.status];
                const cfg = proj.rateConfig;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => setSelectedProjectId(proj.id)}
                    className={`w-full p-3.5 text-left transition-colors ${
                      isSelected ? 'bg-[#EBF2FA]' : 'bg-white hover:bg-[#F5F7FA]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#1B365D]">
                            {proj.code}
                          </span>
                          <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                        </div>
                        <div className="mt-1 truncate text-sm font-semibold text-[#0F172A]">
                          {proj.name}
                        </div>
                      </div>
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditProject(proj);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            openEditProject(proj);
                          }
                        }}
                        aria-label={`Sửa dự án ${proj.name}`}
                        className="rounded-lg p-1.5 text-[#526075] transition-colors hover:bg-white hover:text-[#1B365D]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#526075]">
                      <span>
                        {cfg?.calcMode === 'shift'
                          ? `Theo ca (${cfg.hoursPerShift}h)`
                          : 'Theo giờ'}
                      </span>
                      <span className="tabular-nums font-medium text-[#0F172A]">
                        {formatVnd(cfg?.workerDayRate ?? 0)}/{cfg?.calcMode === 'shift' ? 'ca' : 'giờ'}
                      </span>
                      <span>
                        Mặc định: {proj.defaultAttendanceMode === 'daily' ? 'Theo ngày' : 'Tổng hợp'}
                      </span>
                    </div>
                    {proj.partnerContact && (
                      <div className="mt-1 truncate text-[11px] text-[#526075]">
                        Liên hệ: {proj.partnerContact}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Rate Configuration Editor */}
        <div className="lg:col-span-8">
          {!selectedProject || !rateDraft ? (
            <EmptyState
              icon={<Building2 className="h-5 w-5" />}
              title="Chọn một dự án để xem và cấu hình đơn giá"
              description="Mọi đơn giá công nhân, hệ số OT, phụ cấp chuyên cần và đơn giá thu đối tác được lưu riêng theo từng dự án."
              action={
                <button
                  type="button"
                  onClick={openCreateProject}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2B548E]"
                >
                  <Plus className="h-4 w-4" />
                  Tạo dự án mới
                </button>
              }
            />
          ) : (
            <div className="flex flex-col gap-4 rounded-xl border border-[#DCE3EE] bg-white p-5 shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
              {/* Project Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#DCE3EE] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#1B365D]/10 px-2 py-0.5 font-mono text-xs font-bold text-[#1B365D]">
                      {selectedProject.code}
                    </span>
                    <h3 className="text-base font-bold text-[#0F172A]">{selectedProject.name}</h3>
                    <StatusBadge
                      label={PROJECT_STATUS_META[selectedProject.status].label}
                      tone={PROJECT_STATUS_META[selectedProject.status].tone}
                    />
                  </div>
                  <p className="mt-1 text-xs text-[#526075]">
                    Liên hệ đối tác: {selectedProject.partnerContact || 'Chưa cập nhật'} · Chế độ chấm công mặc định:{' '}
                    {selectedProject.defaultAttendanceMode === 'daily' ? 'Theo ngày (1–31)' : 'Tổng hợp kỳ'}
                  </p>
                  {selectedProject.note && (
                    <p className="mt-1 text-xs italic text-[#526075]">{selectedProject.note}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditProject(selectedProject)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F5F7FA]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Sửa thông tin
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveRates()}
                    disabled={savingRates}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E] disabled:opacity-60"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingRates ? 'Đang lưu...' : 'Lưu bộ đơn giá'}
                  </button>
                </div>
              </div>

              {/* Section 1: Calculation Mode & Worker Day/Night Rates */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-4">
                  <h4 className="text-sm font-semibold text-[#0F172A]">1. Chế độ tính công</h4>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: 'hourly', label: 'Theo Giờ', desc: 'Đơn giá tính theo giờ' },
                        { id: 'shift', label: 'Theo Ca', desc: 'Quy đổi giờ khi tính OT' },
                      ] as Array<{ id: OutsourcedCalcMode; label: string; desc: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateRateField('calcMode', opt.id)}
                        className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                          rateDraft.calcMode === opt.id
                            ? 'border-[#1B365D] bg-[#EBF2FA] text-[#1B365D]'
                            : 'border-[#DCE3EE] bg-white text-[#0F172A] hover:border-[#2B548E]/40'
                        }`}
                      >
                        <div className="text-sm font-semibold">{opt.label}</div>
                        <div className="text-[11px] text-[#526075]">{opt.desc}</div>
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#526075]">
                        Số giờ chuẩn / ca
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0.5"
                        value={rateDraft.hoursPerShift}
                        onChange={(e) =>
                          updateRateField('hoursPerShift', Number(e.target.value) || 0)
                        }
                        className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#526075]">
                        Khấu trừ mặc định / tháng
                      </label>
                      <MoneyInput
                        value={rateDraft.defaultDeduction}
                        onChange={(val) => updateRateField('defaultDeduction', Math.max(0, val))}
                      />
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] text-[#526075]">
                    Khấu trừ mặc định (đồng phục, thẻ xe, v.v.) luôn &ge; 0.
                  </p>
                </div>

                {/* Worker Day & Night Rates */}
                <div className="rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-4">
                  <h4 className="text-sm font-semibold text-[#0F172A]">
                    2. Đơn giá trả người lao động
                  </h4>
                  <div className="mt-3 space-y-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#526075]">
                        Đơn giá ngày (VND/{rateDraft.calcMode === 'hourly' ? 'giờ' : 'ca'})
                      </label>
                      <MoneyInput
                        value={rateDraft.workerDayRate}
                        onChange={(val) => updateRateField('workerDayRate', Math.max(0, val))}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#526075]">
                        Cách tính ca đêm
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            { id: 'percent_markup', label: 'Theo % phụ cấp đêm' },
                            { id: 'fixed_rate', label: 'Đơn giá cố định' },
                          ] as Array<{ id: NightMode; label: string }>
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => updateRateField('nightMode', m.id)}
                            className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                              rateDraft.nightMode === m.id
                                ? 'border-[#1B365D] bg-[#EBF2FA] text-[#1B365D]'
                                : 'border-[#DCE3EE] bg-white text-[#526075] hover:text-[#0F172A]'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      {rateDraft.nightMode === 'percent_markup' ? (
                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#526075]">
                            % phụ cấp đêm (vd: 30)
                          </label>
                          <div className="relative">
                            <input
                              type="number"
                              step="1"
                              min="0"
                              value={rateDraft.nightMarkupPercent}
                              onChange={(e) =>
                                updateRateField(
                                  'nightMarkupPercent',
                                  Math.max(0, Number(e.target.value) || 0),
                                )
                              }
                              className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white py-2 pr-7 pl-3 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                            />
                            <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs font-medium text-[#526075]">
                              %
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#526075]">
                            Đơn giá đêm cố định
                          </label>
                          <MoneyInput
                            value={rateDraft.workerNightRate}
                            onChange={(val) =>
                              updateRateField('workerNightRate', Math.max(0, val))
                            }
                          />
                        </div>
                      )}
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#526075]">
                          PC ca đêm cố định / ca
                        </label>
                        <MoneyInput
                          value={rateDraft.nightExtraAllowance}
                          onChange={(val) =>
                            updateRateField('nightExtraAllowance', Math.max(0, val))
                          }
                        />
                      </div>
                    </div>

                    {ratePreview && (
                      <div className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-xs text-[#526075]">
                        <Calculator className="h-3.5 w-3.5 shrink-0 text-[#1B365D]" />
                        <span>
                          Đơn giá đêm quy đổi:{' '}
                          <strong className="tabular-nums text-[#1B365D]">
                            {formatVnd(ratePreview.nightUnit)}/{ratePreview.unitLabel}
                          </strong>
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 3: 3-tier OT Multipliers */}
              <div className="rounded-xl border border-[#DCE3EE] bg-white p-4">
                <h4 className="text-sm font-semibold text-[#0F172A]">
                  3. Hệ số tăng ca (OT) — áp dụng trên đơn giá giờ quy đổi
                </h4>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#526075]">
                      OT ngày thường (mặc định 1.5)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={rateDraft.otRateNormal}
                      onChange={(e) =>
                        updateRateField('otRateNormal', Math.max(0, Number(e.target.value) || 0))
                      }
                      className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                    />
                    {ratePreview && (
                      <p className="mt-1 text-[11px] text-[#526075]">
                        ≈ <span className="tabular-nums font-medium">{formatVnd(ratePreview.ot1)}</span>/giờ
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#526075]">
                      OT đêm / Chủ nhật (mặc định 2.0)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={rateDraft.otRateWeekend}
                      onChange={(e) =>
                        updateRateField('otRateWeekend', Math.max(0, Number(e.target.value) || 0))
                      }
                      className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                    />
                    {ratePreview && (
                      <p className="mt-1 text-[11px] text-[#526075]">
                        ≈ <span className="tabular-nums font-medium">{formatVnd(ratePreview.ot2)}</span>/giờ
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#526075]">
                      OT Lễ / Tết (mặc định 3.0)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={rateDraft.otRateHoliday}
                      onChange={(e) =>
                        updateRateField('otRateHoliday', Math.max(0, Number(e.target.value) || 0))
                      }
                      className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                    />
                    {ratePreview && (
                      <p className="mt-1 text-[11px] text-[#526075]">
                        ≈ <span className="tabular-nums font-medium">{formatVnd(ratePreview.ot3)}</span>/giờ
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 4: Optional Partner Billing Rates */}
              <div className="rounded-xl border border-[#DCE3EE] bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-[#0F172A]">
                    4. Đơn giá thu đối tác (Tùy chọn — dùng tính lợi nhuận dự án)
                  </h4>
                  <StatusBadge
                    label={
                      partnerInputs.partnerDayRate.trim()
                        ? 'Đã bật doanh thu đối tác'
                        : 'Chưa khai báo (lưu NULL)'
                    }
                    tone={partnerInputs.partnerDayRate.trim() ? 'success' : 'neutral'}
                  />
                </div>
                <div className="mt-2 flex items-start gap-2 rounded-lg bg-[#F5F7FA] px-3 py-2 text-[11px] text-[#526075]">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1B365D]" />
                  <span>
                    Để trống các ô bên dưới nếu chưa muốn theo dõi doanh thu đối tác — hệ thống sẽ lưu giá trị rỗng (NULL), tuyệt đối không tự ép thành 0. Để trống đơn giá đêm hoặc hệ số OT sẽ tái dùng % phụ cấp đêm / hệ số OT trả NLĐ.
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#526075]">
                      Giá thu ngày (₫)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={partnerInputs.partnerDayRate}
                      placeholder="Để trống = NULL"
                      onChange={(e) =>
                        setPartnerInputs((prev) => ({
                          ...prev,
                          partnerDayRate: e.target.value.replace(/[^\d.,]/g, ''),
                        }))
                      }
                      className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#526075]">
                      Giá thu đêm (₫)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={partnerInputs.partnerNightRate}
                      placeholder="Tái dùng %"
                      onChange={(e) =>
                        setPartnerInputs((prev) => ({
                          ...prev,
                          partnerNightRate: e.target.value.replace(/[^\d.,]/g, ''),
                        }))
                      }
                      className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#526075]">
                      HS OT thường
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={partnerInputs.partnerOtRateNormal}
                      placeholder={`Mặc định ${rateDraft.otRateNormal}`}
                      onChange={(e) =>
                        setPartnerInputs((prev) => ({
                          ...prev,
                          partnerOtRateNormal: e.target.value.replace(/[^\d.,]/g, ''),
                        }))
                      }
                      className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#526075]">
                      HS OT đêm / CN
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={partnerInputs.partnerOtRateWeekend}
                      placeholder={`Mặc định ${rateDraft.otRateWeekend}`}
                      onChange={(e) =>
                        setPartnerInputs((prev) => ({
                          ...prev,
                          partnerOtRateWeekend: e.target.value.replace(/[^\d.,]/g, ''),
                        }))
                      }
                      className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#526075]">
                      HS OT Lễ / Tết
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={partnerInputs.partnerOtRateHoliday}
                      placeholder={`Mặc định ${rateDraft.otRateHoliday}`}
                      onChange={(e) =>
                        setPartnerInputs((prev) => ({
                          ...prev,
                          partnerOtRateHoliday: e.target.value.replace(/[^\d.,]/g, ''),
                        }))
                      }
                      className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                    />
                  </div>
                </div>
              </div>

              {/* Section 5: Dynamic Project Allowances */}
              <div className="rounded-xl border border-[#DCE3EE] bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-[#0F172A]">
                      5. Danh sách phụ cấp dự án
                    </h4>
                    <p className="text-[11px] text-[#526075]">
                      Thêm/xóa linh hoạt theo từng khoản: theo ngày công, cố định tháng, hoặc chuyên cần (chỉ hưởng khi đủ số ngày tối thiểu).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addAllowance}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1B365D]/30 bg-[#EBF2FA] px-3 py-1.5 text-xs font-semibold text-[#1B365D] transition-colors hover:bg-[#1B365D] hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Thêm phụ cấp
                  </button>
                </div>

                {rateDraft.allowances.length === 0 ? (
                  <div className="mt-3 rounded-lg border border-dashed border-[#C5D0E0] bg-[#F5F7FA] px-4 py-5 text-center text-xs text-[#526075]">
                    Chưa có phụ cấp nào cho dự án này. Nhấn “Thêm phụ cấp” để bổ sung (vd: Xăng xe, Ăn ca, Nhà trọ, Chuyên cần).
                  </div>
                ) : (
                  <div className="mt-3 space-y-2">
                    {rateDraft.allowances.map((alw) => (
                      <div
                        key={alw.id}
                        className="grid grid-cols-1 gap-2 rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] p-2.5 sm:grid-cols-12 sm:items-center"
                      >
                        <div className="sm:col-span-4">
                          <label className="mb-0.5 block text-[10px] font-medium text-[#526075] sm:hidden">
                            Tên phụ cấp
                          </label>
                          <input
                            type="text"
                            value={alw.name}
                            placeholder="Tên phụ cấp (vd: Chuyên cần)"
                            onChange={(e) => updateAllowance(alw.id, { name: e.target.value })}
                            className="w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-sm text-[#0F172A] outline-none focus:border-[#1B365D]"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <select
                            value={alw.type}
                            onChange={(e) => {
                              const nextType = e.target.value as ProjectAllowanceType;
                              updateAllowance(alw.id, {
                                type: nextType,
                                minDays:
                                  nextType === 'attendance_bonus' ? Math.max(0, alw.minDays ?? 24) : undefined,
                              });
                            }}
                            className="w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-sm text-[#0F172A] outline-none focus:border-[#1B365D]"
                          >
                            {(Object.keys(ALLOWANCE_TYPE_LABELS) as ProjectAllowanceType[]).map(
                              (t) => (
                                <option key={t} value={t}>
                                  {ALLOWANCE_TYPE_LABELS[t]}
                                </option>
                              ),
                            )}
                          </select>
                        </div>
                        <div className={alw.type === 'attendance_bonus' ? 'sm:col-span-2' : 'sm:col-span-4'}>
                          <MoneyInput
                            value={alw.amount}
                            onChange={(val) => updateAllowance(alw.id, { amount: Math.max(0, val) })}
                            className="py-1.5"
                          />
                        </div>
                        {alw.type === 'attendance_bonus' && (
                          <div className="sm:col-span-2">
                            <div className="relative">
                              <input
                                type="number"
                                min="0"
                                step="0.5"
                                value={alw.minDays ?? 0}
                                onChange={(e) =>
                                  updateAllowance(alw.id, {
                                    minDays: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                title="Ngưỡng ngày tối thiểu để hưởng chuyên cần"
                                className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white py-1.5 pr-11 pl-2.5 text-right text-sm text-[#0F172A] outline-none focus:border-[#1B365D]"
                              />
                              <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10px] font-medium text-[#526075]">
                                ngày
                              </span>
                            </div>
                          </div>
                        )}
                        <div className="flex justify-end sm:col-span-1">
                          <button
                            type="button"
                            onClick={() => removeAllowance(alw.id)}
                            aria-label="Xóa dòng phụ cấp"
                            className="rounded-lg p-1.5 text-[#526075] transition-colors hover:bg-[#FFF1E8] hover:text-[#C2410C]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Footer Save Reminder */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DCE3EE] pt-3">
                <div className="text-xs text-[#526075]">
                  Tổng số phụ cấp: <strong>{rateDraft.allowances.length}</strong> · Chế độ:{' '}
                  <strong>
                    {rateDraft.calcMode === 'hourly' ? 'Theo giờ' : `Theo ca (${formatNumberVi(rateDraft.hoursPerShift)}h)`}
                  </strong>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveRates()}
                  disabled={savingRates}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2B548E] disabled:opacity-60"
                >
                  <Save className="h-4 w-4" />
                  {savingRates ? 'Đang lưu...' : 'Lưu bộ đơn giá'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Project Modal */}
      <Modal
        open={projectModalOpen}
        title={projectForm.id ? 'Cập nhật thông tin dự án' : 'Thêm bộ phận / dự án mới'}
        subtitle="Thiết lập thông tin chung; sau khi lưu có thể cấu hình chi tiết đơn giá, OT và phụ cấp."
        onClose={() => setProjectModalOpen(false)}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setProjectModalOpen(false)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="submit"
              form="project-form"
              disabled={savingProject}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              {savingProject ? 'Đang lưu...' : 'Lưu dự án'}
            </button>
          </>
        }
      >
        <form id="project-form" onSubmit={handleSaveProject} className="space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Mã dự án <span className="text-[#C2410C]">*</span>
              </label>
              <input
                type="text"
                required
                value={projectForm.code}
                onChange={(e) => setProjectForm((p) => ({ ...p, code: e.target.value }))}
                placeholder="VD: DA001"
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Tên nhà máy / dự án <span className="text-[#C2410C]">*</span>
              </label>
              <input
                type="text"
                required
                value={projectForm.name}
                onChange={(e) => setProjectForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="VD: Bộ phận / Dự án Foxconn Bắc Ninh"
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Người liên hệ đối tác
              </label>
              <input
                type="text"
                value={projectForm.partnerContact}
                onChange={(e) =>
                  setProjectForm((p) => ({ ...p, partnerContact: e.target.value }))
                }
                placeholder="Tên / SĐT phụ trách nhà máy"
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">Trạng thái</label>
              <select
                value={projectForm.status}
                onChange={(e) =>
                  setProjectForm((p) => ({ ...p, status: e.target.value as ProjectStatus }))
                }
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              >
                <option value="active">Đang chạy</option>
                <option value="paused">Tạm dừng</option>
                <option value="ended">Kết thúc</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#526075]">
              Chế độ chấm công mặc định
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'daily', label: 'Theo ngày (1–31)', desc: 'Lưới ca D/N/OFF từng ngày' },
                  { id: 'summary', label: 'Tổng hợp kỳ', desc: 'Nhập thẳng tổng công cuối tháng' },
                ] as Array<{ id: OutsourcedAttendanceMode; label: string; desc: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setProjectForm((p) => ({ ...p, defaultAttendanceMode: m.id }))}
                  className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                    projectForm.defaultAttendanceMode === m.id
                      ? 'border-[#1B365D] bg-[#EBF2FA] text-[#1B365D]'
                      : 'border-[#DCE3EE] bg-white text-[#0F172A]'
                  }`}
                >
                  <div className="text-xs font-semibold">{m.label}</div>
                  <div className="text-[11px] text-[#526075]">{m.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#526075]">Ghi chú</label>
            <textarea
              rows={2}
              value={projectForm.note}
              onChange={(e) => setProjectForm((p) => ({ ...p, note: e.target.value }))}
              placeholder="Ghi chú nội bộ về quy định ca kíp, kỳ đối soát..."
              className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}
