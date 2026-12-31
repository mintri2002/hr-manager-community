import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Ban,
  Download,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Users,
} from 'lucide-react';
import type {
  AdvanceMethod,
  AdvanceScope,
  AdvanceStatus,
  OfficeEmployee,
  OutsourcedWorker,
  Project,
  SalaryAdvance,
  WorkerProjectAssignment,
} from '../../shared/types';
import {
  ConfirmDialog,
  EmptyState,
  KpiCard,
  Modal,
  MoneyInput,
  StatusBadge,
  useToast,
} from '../components/ui';
import {
  formatDateVi,
  formatMonthVi,
  formatVnd,
  getErrorMessage,
} from '../lib/format';

export interface SalaryAdvancesPageProps {
  month: string;
}

const METHOD_LABEL: Record<AdvanceMethod, string> = {
  cash: 'Tiền mặt',
  bank_transfer: 'Chuyển khoản',
};

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

interface SingleFormState {
  id?: number;
  scope: AdvanceScope;
  employeeId: number | '';
  projectId: number | '';
  workerId: number | '';
  periodMonth: string;
  advanceDate: string;
  amount: number;
  method: AdvanceMethod;
  note: string;
}

export function SalaryAdvancesPage({
  month,
}: SalaryAdvancesPageProps): React.ReactElement {
  const toast = useToast();

  const [advances, setAdvances] = useState<SalaryAdvance[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [employees, setEmployees] = useState<OfficeEmployee[]>([]);
  const [workers, setWorkers] = useState<OutsourcedWorker[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Filters
  const [filterAllMonths, setFilterAllMonths] = useState(false);
  const [scopeFilter, setScopeFilter] = useState<AdvanceScope | 'all'>('all');
  const [projectFilter, setProjectFilter] = useState<number | 'all'>('all');
  const [personFilter, setPersonFilter] = useState<string>('all'); // e.g. "office:1" or "outsourced:2"
  const [statusFilter, setStatusFilter] = useState<AdvanceStatus | 'all'>('all');
  const [search, setSearch] = useState('');

  // Single add/edit modal
  const [singleOpen, setSingleOpen] = useState(false);
  const [singleSaving, setSingleSaving] = useState(false);
  const [singleForm, setSingleForm] = useState<SingleFormState>({
    scope: 'outsourced',
    employeeId: '',
    projectId: '',
    workerId: '',
    periodMonth: month,
    advanceDate: todayIso(),
    amount: 0,
    method: 'cash',
    note: '',
  });
  const [singleFormLocked, setSingleFormLocked] = useState(false);
  const [singleRoster, setSingleRoster] = useState<WorkerProjectAssignment[]>([]);

  // Batch advance modal
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchProjectId, setBatchProjectId] = useState<number | ''>('');
  const [batchPeriodMonth, setBatchPeriodMonth] = useState(month);
  const [batchDate, setBatchDate] = useState(todayIso());
  const [batchMethod, setBatchMethod] = useState<AdvanceMethod>('bank_transfer');
  const [batchDefaultAmount, setBatchDefaultAmount] = useState(0);
  const [batchNote, setBatchNote] = useState('');
  const [batchRoster, setBatchRoster] = useState<WorkerProjectAssignment[]>([]);
  const [batchChecked, setBatchChecked] = useState<Set<number>>(new Set());
  const [batchAmounts, setBatchAmounts] = useState<Map<number, number>>(new Map());
  const [batchLocked, setBatchLocked] = useState(false);
  const [batchLoadingRoster, setBatchLoadingRoster] = useState(false);
  const [batchSaving, setBatchSaving] = useState(false);

  // Cancel confirm dialog
  const [cancelTarget, setCancelTarget] = useState<SalaryAdvance | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const loadMasterData = useCallback(async () => {
    try {
      const [projList, empList, workerList] = await Promise.all([
        window.hrApi.listProjects({ status: 'all' }),
        window.hrApi.listOfficeEmployees({ status: 'all' }),
        window.hrApi.listOutsourcedWorkers({ status: 'all' }),
      ]);
      setProjects(projList);
      setEmployees(empList);
      setWorkers(workerList);
    } catch (err) {
      toast.error(`Không thể tải dữ liệu danh mục: ${getErrorMessage(err)}`);
    }
  }, [toast]);

  const loadAdvances = useCallback(async () => {
    setLoading(true);
    try {
      const list = await window.hrApi.listSalaryAdvances({
        month: filterAllMonths ? undefined : month,
        scope: scopeFilter,
        projectId:
          scopeFilter !== 'office' && projectFilter !== 'all' ? projectFilter : undefined,
        status: statusFilter,
        search: search.trim() || undefined,
      });
      setAdvances(list);
    } catch (err) {
      toast.error(`Không thể tải sổ tạm ứng lương: ${getErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  }, [filterAllMonths, month, scopeFilter, projectFilter, statusFilter, search, toast]);

  useEffect(() => {
    void loadMasterData();
  }, [loadMasterData]);

  useEffect(() => {
    void loadAdvances();
  }, [loadAdvances]);

  // Check lock status & load project roster (including transferred workers) for single modal
  useEffect(() => {
    if (!singleOpen || !/^\d{4}-\d{2}$/.test(singleForm.periodMonth)) {
      setSingleFormLocked(false);
      setSingleRoster([]);
      return;
    }
    let active = true;
    (async () => {
      try {
        if (singleForm.scope === 'office') {
          const p = await window.hrApi.getPeriod(singleForm.periodMonth);
          if (active) {
            setSingleFormLocked(p.officeStatus === 'locked');
            setSingleRoster([]);
          }
        } else if (typeof singleForm.projectId === 'number') {
          const [st, assignments] = await Promise.all([
            window.hrApi.getProjectPeriodState(singleForm.projectId, singleForm.periodMonth),
            window.hrApi.listWorkerAssignments({
              projectId: singleForm.projectId,
              month: singleForm.periodMonth,
            }),
          ]);
          if (active) {
            setSingleFormLocked(st.status === 'locked');
            const deduped = new Map<number, WorkerProjectAssignment>();
            for (const a of assignments) {
              if (!deduped.has(a.workerId)) deduped.set(a.workerId, a);
            }
            setSingleRoster(Array.from(deduped.values()));
          }
        } else if (active) {
          setSingleFormLocked(false);
          setSingleRoster([]);
        }
      } catch {
        if (active) {
          setSingleFormLocked(false);
          setSingleRoster([]);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [singleOpen, singleForm.scope, singleForm.projectId, singleForm.periodMonth]);

  // Load roster & lock state for batch modal
  useEffect(() => {
    if (!batchOpen || typeof batchProjectId !== 'number' || !/^\d{4}-\d{2}$/.test(batchPeriodMonth)) {
      setBatchRoster([]);
      setBatchLocked(false);
      return;
    }
    let active = true;
    (async () => {
      setBatchLoadingRoster(true);
      try {
        const [st, list] = await Promise.all([
          window.hrApi.getProjectPeriodState(batchProjectId, batchPeriodMonth),
          window.hrApi.listWorkerAssignments({
            projectId: batchProjectId,
            month: batchPeriodMonth,
          }),
        ]);
        if (!active) return;
        const deduped = new Map<number, WorkerProjectAssignment>();
        for (const a of list) {
          if (!deduped.has(a.workerId)) deduped.set(a.workerId, a);
        }
        const unique = Array.from(deduped.values());
        setBatchLocked(st.status === 'locked');
        setBatchRoster(unique);
        setBatchChecked(new Set());
        setBatchAmounts(new Map());
      } catch (err) {
        if (active) toast.error(`Không thể tải danh sách công nhân: ${getErrorMessage(err)}`);
      } finally {
        if (active) setBatchLoadingRoster(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [batchOpen, batchProjectId, batchPeriodMonth, toast]);

  const personOptions = useMemo(() => {
    const opts: Array<{ key: string; label: string }> = [];
    if (scopeFilter !== 'outsourced') {
      for (const e of employees) {
        opts.push({ key: `office:${e.id}`, label: `[VP] ${e.employeeCode} — ${e.fullName}` });
      }
    }
    if (scopeFilter !== 'office') {
      for (const w of workers) {
        if (projectFilter !== 'all' && w.currentAssignment?.projectId !== projectFilter) continue;
        opts.push({ key: `outsourced:${w.id}`, label: `[CN] ${w.workerCode} — ${w.fullName}` });
      }
    }
    return opts;
  }, [scopeFilter, projectFilter, employees, workers]);

  const filteredAdvances = useMemo(() => {
    if (personFilter === 'all') return advances;
    const [sc, idStr] = personFilter.split(':');
    const id = Number(idStr);
    return advances.filter((a) =>
      sc === 'office'
        ? a.scope === 'office' && a.employeeId === id
        : a.scope === 'outsourced' && a.workerId === id,
    );
  }, [advances, personFilter]);

  const kpi = useMemo(() => {
    let paidCount = 0;
    let totalPaid = 0;
    let officePaid = 0;
    let outsourcedPaid = 0;
    for (const a of filteredAdvances) {
      if (a.status !== 'paid') continue;
      paidCount += 1;
      totalPaid += a.amount;
      if (a.scope === 'office') officePaid += a.amount;
      else outsourcedPaid += a.amount;
    }
    return { paidCount, totalPaid, officePaid, outsourcedPaid };
  }, [filteredAdvances]);

  const openCreateSingle = () => {
    setSingleForm({
      scope: scopeFilter === 'office' ? 'office' : 'outsourced',
      employeeId: employees[0]?.id ?? '',
      projectId:
        projectFilter !== 'all'
          ? projectFilter
          : (projects.find((p) => p.status === 'active')?.id ?? projects[0]?.id ?? ''),
      workerId: '',
      periodMonth: month,
      advanceDate: todayIso(),
      amount: 0,
      method: 'cash',
      note: '',
    });
    setSingleOpen(true);
  };

  const openEditSingle = (adv: SalaryAdvance) => {
    if (adv.status === 'cancelled') return;
    setSingleForm({
      id: adv.id,
      scope: adv.scope,
      employeeId: adv.employeeId ?? '',
      projectId: adv.projectId ?? '',
      workerId: adv.workerId ?? '',
      periodMonth: adv.periodMonth,
      advanceDate: adv.advanceDate,
      amount: adv.amount,
      method: adv.method,
      note: adv.note,
    });
    setSingleOpen(true);
  };

  const handleSaveSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (singleForm.amount <= 0) {
      toast.warning('Số tiền tạm ứng phải lớn hơn 0.');
      return;
    }
    if (singleForm.scope === 'office' && singleForm.employeeId === '') {
      toast.warning('Vui lòng chọn nhân viên văn phòng.');
      return;
    }
    if (singleForm.scope === 'outsourced') {
      if (singleForm.projectId === '') {
        toast.warning('Vui lòng chọn dự án.');
        return;
      }
      if (singleForm.workerId === '') {
        toast.warning('Vui lòng chọn công nhân cung ứng.');
        return;
      }
    }
    setSingleSaving(true);
    try {
      await window.hrApi.saveSalaryAdvance({
        id: singleForm.id,
        scope: singleForm.scope,
        employeeId: singleForm.scope === 'office' ? Number(singleForm.employeeId) : null,
        workerId: singleForm.scope === 'outsourced' ? Number(singleForm.workerId) : null,
        projectId: singleForm.scope === 'outsourced' ? Number(singleForm.projectId) : null,
        periodMonth: singleForm.periodMonth,
        advanceDate: singleForm.advanceDate,
        amount: singleForm.amount,
        method: singleForm.method,
        status: 'paid',
        note: singleForm.note.trim(),
      });
      setSingleOpen(false);
      toast.success(singleForm.id ? 'Đã cập nhật phiếu tạm ứng.' : 'Đã thêm phiếu tạm ứng mới.');
      await loadAdvances();
    } catch (err) {
      toast.error(`Không thể lưu phiếu tạm ứng: ${getErrorMessage(err)}`);
    } finally {
      setSingleSaving(false);
    }
  };

  const openBatchModal = () => {
    const defaultProjId =
      projectFilter !== 'all'
        ? projectFilter
        : (projects.find((p) => p.status === 'active')?.id ?? projects[0]?.id ?? '');
    setBatchProjectId(defaultProjId);
    setBatchPeriodMonth(month);
    setBatchDate(todayIso());
    setBatchMethod('bank_transfer');
    setBatchDefaultAmount(0);
    setBatchNote('Ứng giữa tháng đợt 1');
    setBatchOpen(true);
  };

  const batchTotalAmount = useMemo(() => {
    let sum = 0;
    for (const wid of batchChecked) {
      sum += batchAmounts.get(wid) ?? batchDefaultAmount;
    }
    return sum;
  }, [batchChecked, batchAmounts, batchDefaultAmount]);

  const handleApplyBatch = async () => {
    if (typeof batchProjectId !== 'number') {
      toast.warning('Vui lòng chọn dự án.');
      return;
    }
    if (batchChecked.size === 0) {
      toast.warning('Vui lòng tick chọn ít nhất 1 công nhân.');
      return;
    }
    const items: Array<Omit<SalaryAdvance, 'id'>> = [];
    for (const workerId of batchChecked) {
      const amt = batchAmounts.get(workerId) ?? batchDefaultAmount;
      if (amt <= 0) {
        const wName = batchRoster.find((r) => r.workerId === workerId)?.workerName ?? `#${workerId}`;
        toast.warning(`Số tiền tạm ứng cho "${wName}" phải lớn hơn 0.`);
        return;
      }
      items.push({
        scope: 'outsourced',
        employeeId: null,
        workerId,
        projectId: batchProjectId,
        periodMonth: batchPeriodMonth,
        advanceDate: batchDate,
        amount: amt,
        method: batchMethod,
        status: 'paid',
        note: batchNote.trim(),
      });
    }

    setBatchSaving(true);
    try {
      await window.hrApi.saveSalaryAdvancesBulk(items);
      setBatchOpen(false);
      toast.success(`Đã tạo ${items.length} phiếu tạm ứng hàng loạt.`);
      await loadAdvances();
    } catch (err) {
      toast.error(`Không thể tạo tạm ứng hàng loạt: ${getErrorMessage(err)}`);
    } finally {
      setBatchSaving(false);
    }
  };

  const handleCancelConfirm = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await window.hrApi.cancelSalaryAdvance(cancelTarget.id);
      setCancelTarget(null);
      toast.success('Đã hủy phiếu tạm ứng.');
      await loadAdvances();
    } catch (err) {
      toast.error(`Không thể hủy phiếu tạm ứng: ${getErrorMessage(err)}`);
    } finally {
      setCancelling(false);
    }
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const res = await window.hrApi.exportReportExcel({
        type: 'salary_advances',
        month: filterAllMonths ? undefined : month,
        projectId: projectFilter !== 'all' ? projectFilter : undefined,
      });
      if (res.cancelled) return;
      if (res.ok) toast.success('Đã xuất Excel danh sách tạm ứng lương.');
      else toast.error(res.message ?? 'Không thể xuất Excel.');
    } catch (err) {
      toast.error(`Lỗi xuất Excel: ${getErrorMessage(err)}`);
    } finally {
      setExporting(false);
    }
  };

  const singleWorkersOptions = useMemo(() => {
    if (singleForm.projectId === '') return workers;
    const rosterIds = new Set(singleRoster.map((r) => r.workerId));
    return workers.filter(
      (w) =>
        rosterIds.has(w.id) ||
        w.currentAssignment?.projectId === singleForm.projectId ||
        w.id === singleForm.workerId,
    );
  }, [workers, singleRoster, singleForm.projectId, singleForm.workerId]);

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#0F172A]">
            Sổ tạm ứng lương {filterAllMonths ? '(Tất cả các kỳ)' : `— Tháng ${formatMonthVi(month)}`}
          </h2>
          <p className="text-xs text-[#526075]">
            Quản lý tập trung phiếu tạm ứng cho cả khối Văn phòng và Nhân sự theo ca / dự án (tách bạch theo từng cặp công nhân / dự án).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F5F7FA] disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5 text-[#1B365D]" />
            Xuất Excel
          </button>
          <button
            type="button"
            onClick={openBatchModal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B365D]/30 bg-[#EBF2FA] px-3 py-2 text-xs font-semibold text-[#1B365D] hover:bg-[#1B365D] hover:text-white"
          >
            <Users className="h-3.5 w-3.5" />
            Tạm ứng hàng loạt
          </button>
          <button
            type="button"
            onClick={openCreateSingle}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2B548E]"
          >
            <Plus className="h-4 w-4" />
            Thêm phiếu tạm ứng
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Số phiếu đã chi"
          value={kpi.paidCount}
          icon={<Banknote className="h-4 w-4" />}
          accent="green"
        />
        <KpiCard
          label="Tổng tạm ứng (đã chi)"
          value={formatVnd(kpi.totalPaid)}
          accent="orange"
        />
        <KpiCard
          label="Khối Văn phòng"
          value={formatVnd(kpi.officePaid)}
          accent="green"
        />
        <KpiCard
          label="Khối Cung ứng"
          value={formatVnd(kpi.outsourcedPaid)}
          accent="amber"
        />
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#DCE3EE] bg-white p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#526075]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên, mã NV, dự án, đợt tạm ứng..."
            className="w-full rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] py-2 pr-3 pl-9 text-sm outline-none focus:border-[#1B365D] focus:bg-white"
          />
        </div>
        <select
          value={filterAllMonths ? 'all' : 'current'}
          onChange={(e) => setFilterAllMonths(e.target.value === 'all')}
          className="rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-2 text-xs font-medium outline-none focus:border-[#1B365D]"
        >
          <option value="current">Kỳ {formatMonthVi(month)}</option>
          <option value="all">Tất cả các kỳ</option>
        </select>
        <select
          value={scopeFilter}
          onChange={(e) => {
            setScopeFilter(e.target.value as AdvanceScope | 'all');
            setPersonFilter('all');
            if (e.target.value === 'office') setProjectFilter('all');
          }}
          className="rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-2 text-xs font-medium outline-none focus:border-[#1B365D]"
        >
          <option value="all">Cả 2 khối</option>
          <option value="office">Văn phòng</option>
          <option value="outsourced">Nhân sự theo ca / dự án</option>
        </select>
        {scopeFilter !== 'office' && (
          <select
            value={projectFilter === 'all' ? 'all' : String(projectFilter)}
            onChange={(e) => {
              setProjectFilter(e.target.value === 'all' ? 'all' : Number(e.target.value));
              setPersonFilter('all');
            }}
            className="rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-2 text-xs font-medium outline-none focus:border-[#1B365D]"
          >
            <option value="all">Tất cả dự án</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </select>
        )}
        <select
          value={personFilter}
          onChange={(e) => setPersonFilter(e.target.value)}
          className="max-w-[210px] rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-2 text-xs font-medium outline-none focus:border-[#1B365D]"
        >
          <option value="all">Tất cả nhân sự</option>
          {personOptions.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as AdvanceStatus | 'all')}
          className="rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-2 text-xs font-medium outline-none focus:border-[#1B365D]"
        >
          <option value="all">Mọi trạng thái</option>
          <option value="paid">Đã chi</option>
          <option value="cancelled">Đã hủy</option>
        </select>
        <button
          type="button"
          onClick={() => void loadAdvances()}
          className="rounded-lg border border-[#DCE3EE] bg-white p-2 text-[#526075] hover:bg-[#F5F7FA]"
          title="Tải lại"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Advances Table */}
      <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        {loading && filteredAdvances.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-[#526075]">
            <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
            Đang tải sổ tạm ứng...
          </div>
        ) : filteredAdvances.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Banknote className="h-5 w-5" />}
              title="Chưa có phiếu tạm ứng nào"
              description="Nhấn “Thêm phiếu tạm ứng” hoặc “Tạm ứng hàng loạt” để ghi nhận đợt ứng lương."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left text-sm">
              <thead className="border-b border-[#DCE3EE] bg-[#F5F7FA] text-xs font-semibold text-[#526075]">
                <tr>
                  <th className="px-3.5 py-3">Ngày ứng</th>
                  <th className="px-3.5 py-3">Kỳ trừ</th>
                  <th className="px-3.5 py-3">Khối</th>
                  <th className="px-3.5 py-3">Dự án</th>
                  <th className="px-3.5 py-3">Nhân sự</th>
                  <th className="px-3.5 py-3 text-right">Số tiền</th>
                  <th className="px-3.5 py-3">Hình thức</th>
                  <th className="px-3.5 py-3">Ghi chú / Đợt</th>
                  <th className="px-3.5 py-3">Trạng thái</th>
                  <th className="px-3.5 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EE]">
                {filteredAdvances.map((adv) => {
                  const isCancelled = adv.status === 'cancelled';
                  return (
                    <tr
                      key={adv.id}
                      className={isCancelled ? 'bg-[#F8FAFC] text-[#94A3B8]' : 'hover:bg-[#F5F7FA]'}
                    >
                      <td className="tabular-nums px-3.5 py-2.5 text-xs">
                        {formatDateVi(adv.advanceDate)}
                      </td>
                      <td className="tabular-nums px-3.5 py-2.5 text-xs font-medium">
                        {formatMonthVi(adv.periodMonth)}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <StatusBadge
                          label={adv.scope === 'office' ? 'Văn phòng' : 'Cung ứng'}
                          tone={adv.scope === 'office' ? 'brand' : 'warning'}
                        />
                      </td>
                      <td className="px-3.5 py-2.5 text-xs">
                        {adv.scope === 'outsourced' ? adv.projectName || `DA #${adv.projectId}` : '—'}
                      </td>
                      <td className="px-3.5 py-2.5 text-xs">
                        <div className={`font-semibold ${isCancelled ? '' : 'text-[#0F172A]'}`}>
                          {adv.personName || '—'}
                        </div>
                        <div className="font-mono text-[11px] text-[#526075]">
                          {adv.personCode || ''}
                        </div>
                      </td>
                      <td
                        className={`tabular-nums px-3.5 py-2.5 text-right text-xs font-bold ${
                          isCancelled ? 'line-through' : 'text-[#E85D1A]'
                        }`}
                      >
                        {formatVnd(adv.amount)}
                      </td>
                      <td className="px-3.5 py-2.5 text-xs">{METHOD_LABEL[adv.method]}</td>
                      <td className="max-w-[200px] truncate px-3.5 py-2.5 text-xs" title={adv.note}>
                        {adv.note || '—'}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <StatusBadge
                          label={isCancelled ? 'Đã hủy' : 'Đã chi'}
                          tone={isCancelled ? 'neutral' : 'success'}
                        />
                      </td>
                      <td className="px-3.5 py-2.5">
                        <div className="flex items-center justify-end gap-1">
                          {!isCancelled && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditSingle(adv)}
                                title="Sửa phiếu tạm ứng"
                                className="rounded-lg p-1.5 text-[#526075] hover:bg-[#EBF2FA] hover:text-[#1B365D]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setCancelTarget(adv)}
                                title="Hủy phiếu tạm ứng"
                                className="rounded-lg p-1.5 text-[#526075] hover:bg-[#FFF1E8] hover:text-[#C2410C]"
                              >
                                <Ban className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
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

      {/* Single Add / Edit Advance Modal */}
      <Modal
        open={singleOpen}
        title={singleForm.id ? 'Chỉnh sửa phiếu tạm ứng' : 'Thêm phiếu tạm ứng lương'}
        onClose={() => setSingleOpen(false)}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setSingleOpen(false)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="submit"
              form="single-advance-form"
              disabled={singleSaving || singleFormLocked}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              {singleSaving ? 'Đang lưu...' : 'Lưu phiếu'}
            </button>
          </>
        }
      >
        <form id="single-advance-form" onSubmit={handleSaveSingle} className="space-y-3.5">
          {singleFormLocked && (
            <div className="flex items-center gap-2 rounded-lg border border-[#C2410C]/25 bg-[#FFF1E8] px-3 py-2 text-xs text-[#9A3412]">
              <Lock className="h-4 w-4 shrink-0 text-[#C2410C]" />
              Kỳ lương tháng {formatMonthVi(singleForm.periodMonth)} đã chốt — không thể thêm hoặc sửa phiếu tạm ứng.
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            {(['outsourced', 'office'] as AdvanceScope[]).map((sc) => (
              <button
                key={sc}
                type="button"
                onClick={() =>
                  setSingleForm((f) => ({
                    ...f,
                    scope: sc,
                    workerId: '',
                    employeeId: sc === 'office' ? (employees[0]?.id ?? '') : '',
                  }))
                }
                className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                  singleForm.scope === sc
                    ? 'border-[#1B365D] bg-[#EBF2FA] text-[#1B365D]'
                    : 'border-[#DCE3EE] bg-white text-[#526075]'
                }`}
              >
                {sc === 'office' ? 'Khối Văn phòng' : 'Nhân sự theo ca / dự án'}
              </button>
            ))}
          </div>

          {singleForm.scope === 'office' ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Nhân viên <span className="text-[#C2410C]">*</span>
              </label>
              <select
                required
                value={singleForm.employeeId === '' ? '' : String(singleForm.employeeId)}
                onChange={(e) =>
                  setSingleForm((f) => ({
                    ...f,
                    employeeId: e.target.value ? Number(e.target.value) : '',
                  }))
                }
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              >
                <option value="">-- Chọn nhân viên --</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} — {emp.fullName}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  Dự án <span className="text-[#C2410C]">*</span>
                </label>
                <select
                  required
                  value={singleForm.projectId === '' ? '' : String(singleForm.projectId)}
                  onChange={(e) =>
                    setSingleForm((f) => ({
                      ...f,
                      projectId: e.target.value ? Number(e.target.value) : '',
                      workerId: '',
                    }))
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
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  Công nhân <span className="text-[#C2410C]">*</span>
                </label>
                <select
                  required
                  value={singleForm.workerId === '' ? '' : String(singleForm.workerId)}
                  onChange={(e) =>
                    setSingleForm((f) => ({
                      ...f,
                      workerId: e.target.value ? Number(e.target.value) : '',
                    }))
                  }
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
                >
                  <option value="">-- Chọn công nhân --</option>
                  {singleWorkersOptions.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.workerCode} — {w.fullName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Ngày ứng <span className="text-[#C2410C]">*</span>
              </label>
              <input
                type="date"
                required
                value={singleForm.advanceDate}
                onChange={(e) => setSingleForm((f) => ({ ...f, advanceDate: e.target.value }))}
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Kỳ lương trừ (YYYY-MM) <span className="text-[#C2410C]">*</span>
              </label>
              <input
                type="month"
                required
                value={singleForm.periodMonth}
                onChange={(e) => setSingleForm((f) => ({ ...f, periodMonth: e.target.value }))}
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Số tiền tạm ứng <span className="text-[#C2410C]">*</span>
              </label>
              <MoneyInput
                value={singleForm.amount}
                onChange={(val) => setSingleForm((f) => ({ ...f, amount: Math.max(0, val) }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Hình thức chi
              </label>
              <select
                value={singleForm.method}
                onChange={(e) =>
                  setSingleForm((f) => ({ ...f, method: e.target.value as AdvanceMethod }))
                }
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              >
                <option value="cash">Tiền mặt</option>
                <option value="bank_transfer">Chuyển khoản</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#526075]">
              Ghi chú / Đợt tạm ứng
            </label>
            <input
              type="text"
              value={singleForm.note}
              onChange={(e) => setSingleForm((f) => ({ ...f, note: e.target.value }))}
              placeholder="VD: Ứng giữa tháng đợt 1"
              className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
            />
          </div>
        </form>
      </Modal>

      {/* Batch Advance Modal */}
      <Modal
        open={batchOpen}
        title="Nhập nhanh tạm ứng hàng loạt theo dự án"
        subtitle="Chọn dự án, ngày ứng, tick chọn danh sách công nhân và nhập số tiền."
        onClose={() => setBatchOpen(false)}
        size="xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-[#526075]">
              Đã chọn <strong className="tabular-nums text-[#0F172A]">{batchChecked.size}</strong> công nhân · Tổng tiền:{' '}
              <strong className="tabular-nums text-[#E85D1A]">{formatVnd(batchTotalAmount)}</strong>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBatchOpen(false)}
                className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={batchSaving || batchLocked || batchChecked.size === 0}
                onClick={() => void handleApplyBatch()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
              >
                <Save className="h-4 w-4" />
                {batchSaving ? 'Đang tạo...' : `Tạo ${batchChecked.size} phiếu tạm ứng`}
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {batchLocked && (
            <div className="flex items-center gap-2 rounded-lg border border-[#C2410C]/25 bg-[#FFF1E8] px-3 py-2 text-xs text-[#9A3412]">
              <Lock className="h-4 w-4 shrink-0 text-[#C2410C]" />
              Kỳ lương dự án tháng {formatMonthVi(batchPeriodMonth)} đã chốt — không thể tạo phiếu tạm ứng hàng loạt.
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Dự án <span className="text-[#C2410C]">*</span>
              </label>
              <select
                value={batchProjectId === '' ? '' : String(batchProjectId)}
                onChange={(e) =>
                  setBatchProjectId(e.target.value ? Number(e.target.value) : '')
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
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">Kỳ trừ</label>
              <input
                type="month"
                value={batchPeriodMonth}
                onChange={(e) => setBatchPeriodMonth(e.target.value)}
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">Ngày ứng</label>
              <input
                type="date"
                value={batchDate}
                onChange={(e) => setBatchDate(e.target.value)}
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Số tiền mặc định / người
              </label>
              <MoneyInput
                value={batchDefaultAmount}
                onChange={(val) => setBatchDefaultAmount(Math.max(0, val))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">Hình thức</label>
              <select
                value={batchMethod}
                onChange={(e) => setBatchMethod(e.target.value as AdvanceMethod)}
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              >
                <option value="bank_transfer">Chuyển khoản</option>
                <option value="cash">Tiền mặt</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                Tên đợt / Ghi chú
              </label>
              <input
                type="text"
                value={batchNote}
                onChange={(e) => setBatchNote(e.target.value)}
                placeholder="VD: Ứng giữa tháng đợt 1"
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-[#0F172A]">
                Danh sách công nhân trong kỳ ({batchRoster.length})
              </span>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setBatchChecked(new Set(batchRoster.map((r) => r.workerId)))
                  }
                  className="font-medium text-[#1B365D] hover:underline"
                >
                  Chọn tất cả
                </button>
                <button
                  type="button"
                  onClick={() => setBatchChecked(new Set())}
                  className="font-medium text-[#526075] hover:underline"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>
            {batchLoadingRoster ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#526075]">
                <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
                Đang tải danh sách công nhân...
              </div>
            ) : batchRoster.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#C5D0E0] bg-[#F5F7FA] px-4 py-6 text-center text-xs text-[#526075]">
                Không có công nhân nào thuộc dự án trong kỳ {formatMonthVi(batchPeriodMonth)}.
              </div>
            ) : (
              <div className="max-h-64 divide-y divide-[#DCE3EE] overflow-y-auto rounded-lg border border-[#DCE3EE]">
                {batchRoster.map((r) => {
                  const checked = batchChecked.has(r.workerId);
                  const customAmt = batchAmounts.get(r.workerId);
                  return (
                    <div
                      key={r.workerId}
                      className={`flex items-center justify-between gap-3 px-3 py-2 text-xs ${
                        checked ? 'bg-[#EBF2FA]/50' : 'bg-white'
                      }`}
                    >
                      <label className="flex flex-1 cursor-pointer items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setBatchChecked((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(r.workerId);
                              else next.delete(r.workerId);
                              return next;
                            });
                          }}
                          className="h-4 w-4 rounded border-[#C5D0E0] accent-[#1B365D]"
                        />
                        <span className="font-mono font-semibold text-[#1B365D]">
                          {r.factoryCardCode || r.workerCode}
                        </span>
                        <span className="font-medium text-[#0F172A]">{r.workerName}</span>
                      </label>
                      <div className="w-40">
                        <MoneyInput
                          value={customAmt ?? batchDefaultAmount}
                          disabled={!checked}
                          onChange={(val) =>
                            setBatchAmounts((prev) => {
                              const next = new Map(prev);
                              next.set(r.workerId, Math.max(0, val));
                              return next;
                            })
                          }
                          className="py-1"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* Cancel Advance Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Hủy phiếu tạm ứng lương"
        message={
          cancelTarget ? (
            <>
              Bạn có chắc muốn hủy phiếu tạm ứng <strong>{formatVnd(cancelTarget.amount)}</strong> của{' '}
              <strong>{cancelTarget.personName}</strong> (kỳ {formatMonthVi(cancelTarget.periodMonth)})?
              <br />
              <span className="mt-1 block text-xs text-[#526075]">
                Phiếu bị hủy sẽ không được khấu trừ vào bảng lương nữa nhưng vẫn lưu vết lịch sử.
              </span>
            </>
          ) : null
        }
        confirmLabel="Xác nhận hủy phiếu"
        tone="danger"
        loading={cancelling}
        onConfirm={() => void handleCancelConfirm()}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
