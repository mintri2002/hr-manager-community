import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  Download,
  Eye,
  FileDown,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type {
  AppSettings,
  OutsourcedPayrollInput,
  OutsourcedPayrollRow,
  PartnerReconciliationRow,
  PayslipViewData,
  Project,
  ProjectCostSummary,
  ProjectExtraCost,
  ProjectPeriodState,
} from '../../shared/types';
import {
  ConfirmDialog,
  Drawer,
  EmptyState,
  KpiCard,
  Modal,
  MoneyInput,
  StatusBadge,
  useToast,
} from '../components/ui';
import {
  formatDateTimeVi,
  formatMonthVi,
  formatNumberVi,
  formatPercent,
  formatVnd,
  getErrorMessage,
} from '../lib/format';

export interface ProjectPayrollPageProps {
  month: string;
}

type PageTab = 'payroll' | 'costs';

const EXTRA_COST_CATEGORIES = [
  'Phí tuyển dụng',
  'Xe đưa đón',
  'Nhà trọ hỗ trợ',
  'Quản lý hiện trường',
  'Bảo hộ lao động',
  'Chi phí khác',
];

function contextKey(projectId: number | null, month: string): string {
  return `${projectId ?? 'none'}|${month}`;
}

function inputsEqual(a: OutsourcedPayrollInput, b: OutsourcedPayrollInput): boolean {
  return (
    (a.otherBonus || 0) === (b.otherBonus || 0) &&
    (a.otherDeduction || 0) === (b.otherDeduction || 0) &&
    (a.note ?? '') === (b.note ?? '')
  );
}

function mergeSavedInputFields(
  current: OutsourcedPayrollInput | undefined,
  submitted: OutsourcedPayrollInput,
  saved: OutsourcedPayrollInput,
): OutsourcedPayrollInput {
  if (!current) return { ...saved };
  return {
    ...saved,
    otherBonus:
      (current.otherBonus || 0) === (submitted.otherBonus || 0)
        ? saved.otherBonus
        : current.otherBonus,
    otherDeduction:
      (current.otherDeduction || 0) === (submitted.otherDeduction || 0)
        ? saved.otherDeduction
        : current.otherDeduction,
    note: (current.note ?? '') === (submitted.note ?? '') ? saved.note : current.note,
  };
}

interface ExtraCostFormState {
  id?: number;
  category: string;
  description: string;
  amount: number;
}

export function ProjectPayrollPage({
  month,
}: ProjectPayrollPageProps): React.ReactElement {
  const toast = useToast();

  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<PageTab>('payroll');

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [periodState, setPeriodState] = useState<ProjectPeriodState | null>(null);
  const [rows, setRows] = useState<OutsourcedPayrollRow[]>([]);
  const [extraCosts, setExtraCosts] = useState<ProjectExtraCost[]>([]);
  const [costSummary, setCostSummary] = useState<ProjectCostSummary | null>(null);
  const [reconRows, setReconRows] = useState<PartnerReconciliationRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [drafts, setDrafts] = useState<Map<number, OutsourcedPayrollInput>>(new Map());
  const draftsRef = useRef<Map<number, OutsourcedPayrollInput>>(new Map());
  const [savingWorkerId, setSavingWorkerId] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const activeContextRef = useRef<string>(contextKey(null, month));
  const pendingSavesRef = useRef<Set<Promise<void>>>(new Set());
  const refreshSeqRef = useRef<number>(0);

  // Confirm dialogs
  const [lockConfirmOpen, setLockConfirmOpen] = useState(false);
  const [unlockConfirmOpen, setUnlockConfirmOpen] = useState(false);
  const [refreshRatesConfirmOpen, setRefreshRatesConfirmOpen] = useState(false);
  const [deleteCostTarget, setDeleteCostTarget] = useState<ProjectExtraCost | null>(null);

  // Formula Drawer & Payslip Preview
  const [drawerWorkerId, setDrawerWorkerId] = useState<number | null>(null);
  const [payslipPreview, setPayslipPreview] = useState<PayslipViewData | null>(null);
  const [loadingPayslip, setLoadingPayslip] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Extra Cost Form Modal
  const [costForm, setCostForm] = useState<ExtraCostFormState | null>(null);
  const [savingCost, setSavingCost] = useState(false);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );
  const isLocked = periodState?.status === 'locked';
  const hasFrozenSnapshots = useMemo(
    () => !isLocked && rows.some((r) => r.isFromSnapshot),
    [isLocked, rows],
  );

  useEffect(() => {
    activeContextRef.current = contextKey(selectedProjectId, month);
  }, [selectedProjectId, month]);

  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);

  const flushPendingSaves = useCallback(async () => {
    while (pendingSavesRef.current.size > 0) {
      await Promise.allSettled(Array.from(pendingSavesRef.current));
    }
  }, []);

  // Load projects & settings on mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [list, loadedSettings] = await Promise.all([
          window.hrApi.listProjects(),
          window.hrApi.getSettings(),
        ]);
        if (!active) return;
        setProjects(list);
        setSettings(loadedSettings);
        setSelectedProjectId((prev) => {
          if (prev !== null && list.some((p) => p.id === prev)) return prev;
          const activeProj = list.find((p) => p.status === 'active') ?? list[0];
          return activeProj ? activeProj.id : null;
        });
        if (list.length === 0) {
          setLoading(false);
        }
      } catch (err) {
        if (active) {
          toast.error(`Không thể tải danh sách dự án: ${getErrorMessage(err)}`);
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [toast]);

  const loadContextData = useCallback(
    async (projectId: number, targetMonth: string) => {
      const ctx = contextKey(projectId, targetMonth);
      const seq = ++refreshSeqRef.current;
      setLoading(true);
      try {
        const [state, payrollRows, costs, summary, recons] = await Promise.all([
          window.hrApi.getProjectPeriodState(projectId, targetMonth),
          window.hrApi.getOutsourcedPayroll(projectId, targetMonth),
          window.hrApi.listProjectExtraCosts(projectId, targetMonth),
          window.hrApi.getProjectCostSummary(projectId, targetMonth),
          window.hrApi.getReconciliations(projectId, targetMonth),
        ]);
        if (activeContextRef.current !== ctx || refreshSeqRef.current !== seq) return;
        setPeriodState(state);
        setRows(payrollRows);
        setExtraCosts(costs);
        setCostSummary(summary);
        setReconRows(recons);
        const nextDrafts = new Map(payrollRows.map((r) => [r.worker.id, { ...r.input }]));
        draftsRef.current = nextDrafts;
        setDrafts(nextDrafts);
      } catch (err) {
        if (activeContextRef.current === ctx && refreshSeqRef.current === seq) {
          toast.error(`Không thể tải bảng lương & chi phí dự án: ${getErrorMessage(err)}`);
        }
      } finally {
        if (activeContextRef.current === ctx) {
          setLoading(false);
        }
      }
    },
    [toast],
  );

  useEffect(() => {
    if (selectedProjectId === null) {
      setPeriodState(null);
      setRows([]);
      setExtraCosts([]);
      setCostSummary(null);
      setReconRows([]);
      setDrafts(new Map());
      return;
    }
    void loadContextData(selectedProjectId, month);
  }, [selectedProjectId, month, loadContextData]);

  // Clear drawer & modals on project/month switch
  useEffect(() => {
    setDrawerWorkerId(null);
    setPayslipPreview(null);
    setCostForm(null);
    setDeleteCostTarget(null);
    setLockConfirmOpen(false);
    setUnlockConfirmOpen(false);
    setRefreshRatesConfirmOpen(false);
  }, [selectedProjectId, month]);

  const totals = useMemo(() => {
    let gross = 0;
    let allowances = 0;
    let advances = 0;
    let deductions = 0;
    let net = 0;
    let reconSourceCount = 0;
    for (const r of rows) {
      gross += r.result.grossPay;
      allowances += r.result.totalAllowances;
      advances += r.result.totalAdvance;
      deductions += r.result.totalDeductions;
      net += r.result.netPay;
      if (r.source === 'reconciliation') reconSourceCount += 1;
    }
    return {
      count: rows.length,
      gross,
      allowances,
      advances,
      deductions,
      net,
      reconSourceCount,
    };
  }, [rows]);

  const reconAlerts = useMemo(() => {
    let mismatch = 0;
    let onlyPartner = 0;
    for (const r of reconRows) {
      if (r.matchStatus === 'mismatch') mismatch += 1;
      if (r.matchStatus === 'only_partner' && r.workerId === null) onlyPartner += 1;
    }
    return { mismatch, onlyPartner };
  }, [reconRows]);

  const drawerRow = useMemo(
    () => (drawerWorkerId !== null ? rows.find((r) => r.worker.id === drawerWorkerId) ?? null : null),
    [rows, drawerWorkerId],
  );

  const getDraft = (row: OutsourcedPayrollRow): OutsourcedPayrollInput => {
    return drafts.get(row.worker.id) ?? row.input;
  };

  const patchDraft = (
    workerId: number,
    base: OutsourcedPayrollInput,
    patch: Partial<OutsourcedPayrollInput>,
  ) => {
    const current = draftsRef.current.get(workerId) ?? base;
    const updated = { ...current, ...patch };
    const next = new Map(draftsRef.current);
    next.set(workerId, updated);
    draftsRef.current = next;
    setDrafts(next);
  };

  const commitRowInput = (
    row: OutsourcedPayrollRow,
    override?: Partial<OutsourcedPayrollInput>,
  ): Promise<void> => {
    if (isLocked || selectedProjectId === null) return Promise.resolve();
    const baseDraft = draftsRef.current.get(row.worker.id) ?? row.input;
    const submittedInput: OutsourcedPayrollInput = {
      ...baseDraft,
      ...override,
      workerId: row.worker.id,
      projectId: selectedProjectId,
      month,
    };
    if (inputsEqual(submittedInput, row.input)) return Promise.resolve();

    const ctx = contextKey(selectedProjectId, month);
    const workerId = row.worker.id;

    const savePromise = (async () => {
      setSavingWorkerId(workerId);
      try {
        await window.hrApi.saveOutsourcedPayrollInput(submittedInput);
        if (activeContextRef.current !== ctx) return;
        const seq = ++refreshSeqRef.current;
        const [updatedRows, updatedSummary] = await Promise.all([
          window.hrApi.getOutsourcedPayroll(selectedProjectId, month),
          window.hrApi.getProjectCostSummary(selectedProjectId, month),
        ]);
        if (activeContextRef.current !== ctx || refreshSeqRef.current !== seq) return;
        setRows(updatedRows);
        setCostSummary(updatedSummary);
        const savedRow = updatedRows.find((r) => r.worker.id === workerId);
        if (savedRow) {
          const next = new Map(draftsRef.current);
          next.set(
            workerId,
            mergeSavedInputFields(draftsRef.current.get(workerId), submittedInput, savedRow.input),
          );
          draftsRef.current = next;
          setDrafts(next);
        }
      } catch (err) {
        if (activeContextRef.current === ctx) {
          toast.error(`Không thể lưu thưởng/khấu trừ công nhân: ${getErrorMessage(err)}`);
        }
      } finally {
        if (activeContextRef.current === ctx) {
          setSavingWorkerId((cur) => (cur === workerId ? null : cur));
        }
      }
    })();

    pendingSavesRef.current.add(savePromise);
    void savePromise.finally(() => {
      pendingSavesRef.current.delete(savePromise);
    });
    return savePromise;
  };

  /* ==================== PERIOD ACTIONS ==================== */

  const handleLockPeriod = async () => {
    if (selectedProjectId === null) return;
    const ctx = contextKey(selectedProjectId, month);
    setBusyAction('lock');
    try {
      await flushPendingSaves();
      await window.hrApi.lockProjectPeriod(selectedProjectId, month);
      if (activeContextRef.current !== ctx) return;
      await loadContextData(selectedProjectId, month);
      setLockConfirmOpen(false);
      toast.success(`Đã chốt kỳ lương dự án ${selectedProject?.code ?? ''} — Tháng ${formatMonthVi(month)}.`);
    } catch (err) {
      toast.error(`Không thể chốt kỳ lương dự án: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnlockPeriod = async () => {
    if (selectedProjectId === null) return;
    const ctx = contextKey(selectedProjectId, month);
    setBusyAction('unlock');
    try {
      await flushPendingSaves();
      await window.hrApi.unlockProjectPeriod(selectedProjectId, month, false);
      if (activeContextRef.current !== ctx) return;
      await loadContextData(selectedProjectId, month);
      setUnlockConfirmOpen(false);
      toast.success('Đã mở khóa kỳ lương (đơn giá cũ từ bản chụp vẫn được giữ nguyên).');
    } catch (err) {
      toast.error(`Không thể mở khóa kỳ lương: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshRates = async () => {
    if (selectedProjectId === null) return;
    const ctx = contextKey(selectedProjectId, month);
    setBusyAction('refresh-rates');
    try {
      await flushPendingSaves();
      await window.hrApi.refreshProjectPeriodRates(selectedProjectId, month);
      if (activeContextRef.current !== ctx) return;
      await loadContextData(selectedProjectId, month);
      setRefreshRatesConfirmOpen(false);
      toast.success('Đã cập nhật lại đơn giá theo cấu hình dự án và hồ sơ hiện tại.');
    } catch (err) {
      toast.error(`Không thể cập nhật lại đơn giá: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefresh = async () => {
    if (selectedProjectId === null) return;
    await flushPendingSaves();
    await loadContextData(selectedProjectId, month);
  };

  const handleExportExcel = async () => {
    if (selectedProjectId === null) return;
    setBusyAction('export');
    try {
      await flushPendingSaves();
      const res = await window.hrApi.exportReportExcel({
        type: 'project_payroll',
        month,
        projectId: selectedProjectId,
      });
      if (res.ok) {
        toast.success(res.message ?? 'Đã xuất Excel bảng lương & chi phí dự án.');
      } else if (!res.cancelled) {
        toast.error(res.message ?? 'Xuất Excel thất bại.');
      }
    } catch (err) {
      toast.error(`Lỗi khi xuất Excel: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  /* ==================== PAYSLIP PREVIEW & PDF ==================== */

  const handlePreviewPayslip = async (workerId: number) => {
    if (selectedProjectId === null) return;
    setDrawerWorkerId(workerId);
    setLoadingPayslip(true);
    try {
      await flushPendingSaves();
      const views = await window.hrApi.buildPayslipViews({
        scope: 'outsourced',
        month,
        projectId: selectedProjectId,
        ids: [workerId],
      });
      if (views.length > 0) {
        setPayslipPreview(views[0]);
      } else {
        toast.warning('Không tạo được dữ liệu xem trước phiếu lương.');
      }
    } catch (err) {
      toast.error(`Không thể mở phiếu lương: ${getErrorMessage(err)}`);
    } finally {
      setLoadingPayslip(false);
    }
  };

  const handleExportPayslipPdf = async (workerId: number) => {
    if (selectedProjectId === null) return;
    setExportingPdf(true);
    try {
      await flushPendingSaves();
      const res = await window.hrApi.exportPayslipsPdf({
        scope: 'outsourced',
        month,
        projectId: selectedProjectId,
        ids: [workerId],
        mode: 'merged',
      });
      if (res.ok) {
        toast.success(res.message ?? 'Đã xuất PDF phiếu lương.');
      } else if (!res.cancelled) {
        toast.error(res.message ?? 'Xuất PDF thất bại.');
      }
    } catch (err) {
      toast.error(`Lỗi khi xuất PDF phiếu lương: ${getErrorMessage(err)}`);
    } finally {
      setExportingPdf(false);
    }
  };

  /* ==================== EXTRA COSTS CRUD ==================== */

  const handleSaveExtraCost = async () => {
    if (!costForm || selectedProjectId === null || isLocked) return;
    if (!costForm.category.trim()) {
      toast.warning('Vui lòng chọn hoặc nhập hạng mục chi phí.');
      return;
    }
    if (!Number.isFinite(costForm.amount) || costForm.amount <= 0) {
      toast.warning('Số tiền chi phí phát sinh phải lớn hơn 0.');
      return;
    }

    const ctx = contextKey(selectedProjectId, month);
    setSavingCost(true);
    try {
      await flushPendingSaves();
      await window.hrApi.saveProjectExtraCost({
        id: costForm.id,
        projectId: selectedProjectId,
        month,
        category: costForm.category.trim(),
        description: costForm.description.trim(),
        amount: Math.round(costForm.amount),
      });
      if (activeContextRef.current !== ctx) return;
      setCostForm(null);
      toast.success(costForm.id ? 'Đã cập nhật chi phí phát sinh.' : 'Đã thêm chi phí phát sinh.');
      const seq = ++refreshSeqRef.current;
      const [costs, summary] = await Promise.all([
        window.hrApi.listProjectExtraCosts(selectedProjectId, month),
        window.hrApi.getProjectCostSummary(selectedProjectId, month),
      ]);
      if (activeContextRef.current !== ctx || refreshSeqRef.current !== seq) return;
      setExtraCosts(costs);
      setCostSummary(summary);
    } catch (err) {
      toast.error(`Không thể lưu chi phí phát sinh: ${getErrorMessage(err)}`);
    } finally {
      setSavingCost(false);
    }
  };

  const handleDeleteExtraCost = async () => {
    if (!deleteCostTarget || selectedProjectId === null || isLocked) return;
    const ctx = contextKey(selectedProjectId, month);
    setBusyAction('delete-cost');
    try {
      await window.hrApi.deleteProjectExtraCost(deleteCostTarget.id);
      if (activeContextRef.current !== ctx) return;
      setDeleteCostTarget(null);
      toast.success('Đã xóa khoản chi phí phát sinh.');
      const seq = ++refreshSeqRef.current;
      const [costs, summary] = await Promise.all([
        window.hrApi.listProjectExtraCosts(selectedProjectId, month),
        window.hrApi.getProjectCostSummary(selectedProjectId, month),
      ]);
      if (activeContextRef.current !== ctx || refreshSeqRef.current !== seq) return;
      setExtraCosts(costs);
      setCostSummary(summary);
    } catch (err) {
      toast.error(`Không thể xóa chi phí phát sinh: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  if (projects.length === 0 && !loading) {
    return (
      <div className="mx-auto max-w-4xl py-8">
        <EmptyState
          icon={<Building2 className="h-5 w-5" />}
          title="Chưa có bộ phận / dự án nào"
          description="Vui lòng tạo ít nhất một dự án ở màn hình Bộ phận / Dự án & Đơn giá để tính lương và chi phí."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE3EE] bg-white p-3.5 shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <label htmlFor="pp-project-select" className="text-xs font-semibold text-[#526075]">
              Dự án:
            </label>
            <select
              id="pp-project-select"
              value={selectedProjectId ?? ''}
              onChange={(e) => setSelectedProjectId(e.target.value ? Number(e.target.value) : null)}
              className="min-w-[240px] rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-sm font-medium text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          </div>

          {periodState && (
            <StatusBadge
              label={
                isLocked
                  ? `Đã chốt${periodState.lockedAt ? ` (${formatDateTimeVi(periodState.lockedAt)})` : ''}`
                  : 'Đang mở'
              }
              tone={isLocked ? 'danger' : 'success'}
            />
          )}
          {selectedProject?.rateConfig && (
            <StatusBadge
              label={
                selectedProject.rateConfig.calcMode === 'hourly'
                  ? 'Theo Giờ'
                  : `Theo Ca (${selectedProject.rateConfig.hoursPerShift}h)`
              }
              tone="brand"
            />
          )}
          {rows.length > 0 && (
            <StatusBadge
              label={
                totals.reconSourceCount === rows.length
                  ? 'Nguồn: Đối chiếu đối tác'
                  : totals.reconSourceCount > 0
                    ? `Đối chiếu: ${totals.reconSourceCount}/${rows.length}`
                    : 'Nguồn: Chấm công nội bộ'
              }
              tone="neutral"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasFrozenSnapshots && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => setRefreshRatesConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#C2410C]/35 bg-[#FFF1E8] px-3 py-1.5 text-xs font-semibold text-[#C2410C] hover:bg-[#FDE4D3] disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Cập nhật lại đơn giá từ hồ sơ hiện tại
            </button>
          )}

          <button
            type="button"
            disabled={loading || busyAction !== null || selectedProjectId === null}
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Xuất Excel
          </button>

          {isLocked ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => setUnlockConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E85D1A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#CF4F13] disabled:opacity-50"
            >
              <LockOpen className="h-3.5 w-3.5" />
              Mở khóa kỳ
            </button>
          ) : (
            <button
              type="button"
              disabled={loading || busyAction !== null || rows.length === 0}
              onClick={() => setLockConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-50"
            >
              <Lock className="h-3.5 w-3.5" />
              Chốt kỳ lương
            </button>
          )}

          <button
            type="button"
            disabled={loading || busyAction !== null}
            onClick={() => void handleRefresh()}
            title="Làm mới dữ liệu"
            className="rounded-lg border border-[#DCE3EE] bg-white p-1.5 text-[#526075] hover:bg-[#F1F5F9] hover:text-[#0F172A] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Banners */}
      {hasFrozenSnapshots && (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#B45309]/25 bg-[#FEF6E6] px-4 py-2.5 text-xs text-[#92400E]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
          <span>
            Kỳ lương này đang ở trạng thái <strong>Mở khóa</strong> nhưng vẫn giữ nguyên{' '}
            <strong>đơn giá cũ từ bản chụp chốt kỳ</strong> để không làm thay đổi lịch sử khi sửa sai
            sót. Nếu thực sự muốn áp dụng đơn giá dự án/cá nhân hiện tại, hãy bấm nút{' '}
            <strong>&ldquo;Cập nhật lại đơn giá từ hồ sơ hiện tại&rdquo;</strong>.
          </span>
        </div>
      )}

      {!isLocked && (reconAlerts.mismatch > 0 || reconAlerts.onlyPartner > 0) && (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#C2410C]/25 bg-[#FFF1E8] px-4 py-2.5 text-xs text-[#9A3412]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C2410C]" />
          <span>
            Lưu ý đối chiếu công tháng {formatMonthVi(month)}:{' '}
            {reconAlerts.mismatch > 0 && (
              <>
                <strong>{reconAlerts.mismatch} dòng đang lệch</strong>
              </>
            )}
            {reconAlerts.mismatch > 0 && reconAlerts.onlyPartner > 0 && ' · '}
            {reconAlerts.onlyPartner > 0 && (
              <>
                <strong>{reconAlerts.onlyPartner} dòng &ldquo;Chỉ có ở Đối tác&rdquo;</strong> chưa gắn
                hồ sơ (tạm thời chưa tính vào bảng lương)
              </>
            )}
            .
          </span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-[#DCE3EE]">
        <button
          type="button"
          onClick={() => setActiveTab('payroll')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${
            activeTab === 'payroll'
              ? 'border-[#1B365D] text-[#1B365D]'
              : 'border-transparent text-[#526075] hover:text-[#0F172A]'
          }`}
        >
          <Wallet className="h-4 w-4" />
          Bảng lương công nhân
          <span className="tabular-nums rounded-full bg-[#EBF2FA] px-2 py-0.5 text-[11px] font-bold text-[#1B365D]">
            {rows.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('costs')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${
            activeTab === 'costs'
              ? 'border-[#1B365D] text-[#1B365D]'
              : 'border-transparent text-[#526075] hover:text-[#0F172A]'
          }`}
        >
          <Building2 className="h-4 w-4" />
          Tổng hợp chi phí dự án
          {extraCosts.length > 0 && (
            <span className="tabular-nums rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-bold text-[#526075]">
              +{extraCosts.length} mục
            </span>
          )}
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center rounded-xl border border-[#DCE3EE] bg-white py-16 text-sm text-[#526075]">
          <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[#1B365D]" />
          Đang tính bảng lương & chi phí dự án...
        </div>
      ) : activeTab === 'payroll' ? (
        /* ==================== TAB 1: WORKER PAYROLL ==================== */
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              label="Công nhân tính lương"
              value={totals.count}
              sublabel={`Tháng ${formatMonthVi(month)}`}
              accent="neutral"
            />
            <KpiCard
              label="Tổng thu nhập (Gross)"
              value={formatVnd(totals.gross)}
              sublabel={`Phụ cấp: ${formatVnd(totals.allowances)}`}
              accent="green"
            />
            <KpiCard
              label="Tạm ứng đã trừ (theo DA)"
              value={formatVnd(totals.advances)}
              sublabel={`Tổng khấu trừ: ${formatVnd(totals.deductions)}`}
              accent="amber"
            />
            <KpiCard
              label="Tổng thực lĩnh còn phải chi"
              value={formatVnd(totals.net)}
              sublabel={settings?.roundingStep === 1000 ? 'Làm tròn đến 1.000 ₫' : 'Làm tròn đến 1 ₫'}
              accent="orange"
            />
          </div>

          {rows.length === 0 ? (
            <EmptyState
              icon={<Wallet className="h-5 w-5" />}
              title={`Chưa có công nhân nào trong bảng lương Tháng ${formatMonthVi(month)}`}
              description="Phân công công nhân vào dự án hoặc nhập chấm công / đối chiếu bảng công để hệ thống tự động tính lương."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1280px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="bg-[#1B365D] text-white">
                      <th className="px-3 py-2.5 font-semibold">Công nhân</th>
                      <th className="px-2 py-2.5 text-right font-semibold">Ngày / Đêm</th>
                      <th className="px-2 py-2.5 text-right font-semibold">OT (h)</th>
                      <th className="px-2 py-2.5 text-right font-semibold">Tiền công & OT</th>
                      <th className="px-2 py-2.5 text-right font-semibold">Phụ cấp</th>
                      <th className="w-32 px-2 py-2.5 text-right font-semibold">Thưởng khác</th>
                      <th className="px-2 py-2.5 text-right font-semibold">Gross</th>
                      <th className="px-2 py-2.5 text-right font-semibold">Tạm ứng</th>
                      <th className="px-2 py-2.5 text-right font-semibold">KT mặc định</th>
                      <th className="w-32 px-2 py-2.5 text-right font-semibold">KT khác</th>
                      <th className="px-2 py-2.5 text-right font-semibold">Thực lĩnh</th>
                      <th className="w-36 px-2 py-2.5 font-semibold">Ghi chú</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EF]">
                    {rows.map((row) => {
                      const draft = getDraft(row);
                      const r = row.result;
                      const isSaving = savingWorkerId === row.worker.id;
                      const hasOverride =
                        row.assignment.overrideRates &&
                        Object.keys(row.assignment.overrideRates).length > 0;
                      const totalOtHours = r.otNormal + r.otWeekend + r.otHoliday;
                      const baseWorkAndOt = r.dayPay + r.nightPay + r.nightExtraPay + r.totalOtPay;
                      const unit = r.calcMode === 'hourly' ? 'h' : 'ca';

                      return (
                        <tr
                          key={row.worker.id}
                          className={`transition-colors hover:bg-[#F5F7FA] ${isSaving ? 'opacity-75' : ''}`}
                        >
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="tabular-nums font-bold text-[#1B365D]">
                                {row.worker.workerCode}
                              </span>
                              {row.assignment.factoryCardCode && (
                                <span className="tabular-nums rounded bg-[#F1F5F9] px-1.5 py-0.2 text-[10px] font-semibold text-[#475569]">
                                  {row.assignment.factoryCardCode}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 font-semibold text-[#0F172A]">
                              {row.worker.fullName}
                            </div>
                            <div className="mt-0.5 flex flex-wrap gap-1">
                              <span
                                className={`rounded px-1 py-0.2 text-[10px] font-medium ${
                                  row.source === 'reconciliation'
                                    ? 'bg-[#EBF2FA] text-[#2B548E]'
                                    : 'bg-[#F1F5F9] text-[#64748B]'
                                }`}
                              >
                                {row.source === 'reconciliation' ? 'Đối chiếu' : 'Nội bộ'}
                              </span>
                              {hasOverride && (
                                <span className="rounded bg-[#FEF6E6] px-1 py-0.2 text-[10px] font-medium text-[#B45309]">
                                  Đơn giá riêng
                                </span>
                              )}
                              {row.isFromSnapshot && (
                                <span className="rounded bg-[#FFF1E8] px-1 py-0.2 text-[10px] font-medium text-[#C2410C]">
                                  Snapshot
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="tabular-nums px-2 py-2.5 text-right">
                            <div>
                              {formatNumberVi(r.dayQty)} / {formatNumberVi(r.nightQty)} {unit}
                            </div>
                            {r.calcMode === 'hourly' && (
                              <div className="text-[10px] text-[#526075]">
                                {formatNumberVi(r.workDaysCount)} ngày
                                {r.nightShiftCount > 0 ? ` · ${formatNumberVi(r.nightShiftCount)} đêm` : ''}
                              </div>
                            )}
                          </td>

                          <td className="tabular-nums px-2 py-2.5 text-right">
                            <div className="font-medium">{formatNumberVi(totalOtHours)}</div>
                            {totalOtHours > 0 && (
                              <div className="text-[10px] text-[#526075]">
                                {formatNumberVi(r.otNormal)}/{formatNumberVi(r.otWeekend)}/{formatNumberVi(r.otHoliday)}
                              </div>
                            )}
                          </td>

                          <td className="tabular-nums px-2 py-2.5 text-right font-medium text-[#0F172A]">
                            {formatVnd(baseWorkAndOt, false)}
                          </td>

                          <td className="tabular-nums px-2 py-2.5 text-right text-[#2B548E]">
                            {formatVnd(r.totalAllowances, false)}
                          </td>

                          <td className="px-2 py-2.5">
                            <div
                              onBlurCapture={() => {
                                void commitRowInput(row);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
                                  e.target.blur();
                                }
                              }}
                            >
                              <MoneyInput
                                value={draft.otherBonus}
                                disabled={isLocked}
                                showSuffix={false}
                                className="py-1 text-xs"
                                onChange={(val) => {
                                  patchDraft(row.worker.id, row.input, { otherBonus: val });
                                }}
                              />
                            </div>
                          </td>

                          <td className="tabular-nums px-2 py-2.5 text-right font-semibold text-[#0F172A]">
                            {formatVnd(r.grossPay, false)}
                          </td>

                          <td className="tabular-nums px-2 py-2.5 text-right font-medium text-[#B45309]">
                            {r.totalAdvance > 0 ? `−${formatVnd(r.totalAdvance, false)}` : '0'}
                          </td>

                          <td className="tabular-nums px-2 py-2.5 text-right text-[#526075]">
                            {r.defaultDeduction > 0 ? `−${formatVnd(r.defaultDeduction, false)}` : '0'}
                          </td>

                          <td className="px-2 py-2.5">
                            <div
                              onBlurCapture={() => {
                                void commitRowInput(row);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
                                  e.target.blur();
                                }
                              }}
                            >
                              <MoneyInput
                                value={draft.otherDeduction}
                                disabled={isLocked}
                                showSuffix={false}
                                className="py-1 text-xs"
                                onChange={(val) => {
                                  patchDraft(row.worker.id, row.input, { otherDeduction: val });
                                }}
                              />
                            </div>
                          </td>

                          <td className="tabular-nums px-2 py-2.5 text-right font-bold text-[#1B365D]">
                            {formatVnd(r.netPay, false)}
                          </td>

                          <td className="px-2 py-2.5">
                            <input
                              type="text"
                              disabled={isLocked}
                              value={draft.note}
                              onChange={(e) =>
                                patchDraft(row.worker.id, row.input, { note: e.target.value })
                              }
                              onBlur={() => {
                                void commitRowInput(row);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') e.currentTarget.blur();
                              }}
                              placeholder="Ghi chú..."
                              className="w-full rounded border border-[#DCE3EE] bg-white px-2 py-1 text-xs text-[#0F172A] outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                            />
                          </td>

                          <td className="px-3 py-2.5 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => setDrawerWorkerId(row.worker.id)}
                                title="Xem diễn giải công thức"
                                className="rounded-md border border-[#DCE3EE] bg-white p-1.5 text-[#1B365D] hover:bg-[#EBF2FA]"
                              >
                                <Calculator className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={loadingPayslip}
                                onClick={() => void handlePreviewPayslip(row.worker.id)}
                                title="Xem / Xuất phiếu lương"
                                className="rounded-md border border-[#DCE3EE] bg-white p-1.5 text-[#526075] hover:bg-[#F1F5F9] hover:text-[#0F172A] disabled:opacity-50"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-[#1B365D] bg-[#EBF2FA] font-bold text-[#0F172A]">
                      <td colSpan={6} className="px-3 py-2.5 text-right">
                        Tổng cộng ({totals.count} công nhân):
                      </td>
                      <td className="tabular-nums px-2 py-2.5 text-right">
                        {formatVnd(totals.gross, false)}
                      </td>
                      <td className="tabular-nums px-2 py-2.5 text-right text-[#B45309]">
                        −{formatVnd(totals.advances, false)}
                      </td>
                      <td colSpan={2} className="tabular-nums px-2 py-2.5 text-right text-[#C2410C]">
                        KT: −{formatVnd(totals.deductions - totals.advances, false)}
                      </td>
                      <td className="tabular-nums px-2 py-2.5 text-right text-[#1B365D]">
                        {formatVnd(totals.net, false)}
                      </td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* ==================== TAB 2: PROJECT COST SUMMARY ==================== */
        <div className="space-y-4">
          {costSummary && (
            <>
              {/* Auto Totals KPI Grid */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard
                  label="Tổng quân số tính lương"
                  value={costSummary.workerCount}
                  sublabel={`Ngày: ${formatNumberVi(costSummary.totalDayQty)} · Đêm: ${formatNumberVi(costSummary.totalNightQty)} · OT: ${formatNumberVi(costSummary.totalOtHours)}h`}
                  accent="neutral"
                />
                <KpiCard
                  label="Tổng quỹ lương gộp NLĐ"
                  value={formatVnd(costSummary.totalWorkerGross)}
                  sublabel={`Phụ cấp: ${formatVnd(costSummary.totalAllowances)} · Thưởng: ${formatVnd(costSummary.totalOtherBonus)}`}
                  accent="green"
                />
                <KpiCard
                  label="Chi phí phát sinh dự án"
                  value={formatVnd(costSummary.totalExtraCosts)}
                  sublabel={`${extraCosts.length} hạng mục đã ghi nhận`}
                  accent="amber"
                />
                <KpiCard
                  label="Tổng chi phí dự án"
                  value={formatVnd(costSummary.totalProjectCost)}
                  sublabel={`Đã ứng: ${formatVnd(costSummary.totalAdvance)} · Còn chi: ${formatVnd(costSummary.totalNetPay)}`}
                  accent="orange"
                />
              </div>

              {/* Optional Partner Revenue / Profit / Margin Card */}
              {costSummary.hasPartnerRates ? (
                <div className="rounded-xl border border-[#1B365D]/25 bg-white p-5 shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {costSummary.profit >= 0 ? (
                        <TrendingUp className="h-5 w-5 text-[#2B548E]" />
                      ) : (
                        <TrendingDown className="h-5 w-5 text-[#C2410C]" />
                      )}
                      <h3 className="text-sm font-bold text-[#0F172A]">
                        Doanh thu & Lợi nhuận gộp ước tính (theo đơn giá thu đối tác)
                      </h3>
                    </div>
                    <StatusBadge
                      label={`Biên lợi nhuận: ${formatPercent(costSummary.marginPercent)}`}
                      tone={costSummary.profit >= 0 ? 'success' : 'danger'}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-3.5">
                      <div className="text-xs font-medium text-[#526075]">Doanh thu dự kiến</div>
                      <div className="tabular-nums mt-1 text-lg font-bold text-[#1B365D]">
                        {formatVnd(costSummary.revenue)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-3.5">
                      <div className="text-xs font-medium text-[#526075]">Tổng chi phí dự án</div>
                      <div className="tabular-nums mt-1 text-lg font-bold text-[#0F172A]">
                        {formatVnd(costSummary.totalProjectCost)}
                      </div>
                    </div>
                    <div
                      className={`rounded-xl border p-3.5 ${
                        costSummary.profit >= 0
                          ? 'border-[#2B548E]/25 bg-[#EBF2FA]'
                          : 'border-[#C2410C]/25 bg-[#FFF1E8]'
                      }`}
                    >
                      <div className="text-xs font-medium text-[#526075]">
                        Lợi nhuận gộp ước tính
                      </div>
                      <div
                        className={`tabular-nums mt-1 text-lg font-bold ${
                          costSummary.profit >= 0 ? 'text-[#1B365D]' : 'text-[#C2410C]'
                        }`}
                      >
                        {formatVnd(costSummary.profit)}
                      </div>
                    </div>
                  </div>

                  {/* Simple Cost vs Revenue bar */}
                  {costSummary.revenue > 0 && (
                    <div className="mt-4 space-y-1">
                      <div className="flex justify-between text-[11px] text-[#526075]">
                        <span>Tỷ trọng chi phí / doanh thu</span>
                        <span className="tabular-nums font-semibold">
                          {formatPercent(
                            Math.min(999, (costSummary.totalProjectCost / costSummary.revenue) * 100),
                          )}
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EBF2FA]">
                        <div
                          className={`h-full rounded-full transition-all ${
                            costSummary.profit >= 0 ? 'bg-[#1B365D]' : 'bg-[#C2410C]'
                          }`}
                          style={{
                            width: `${Math.min(
                              100,
                              Math.max(0, (costSummary.totalProjectCost / costSummary.revenue) * 100),
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#C5D0E0] bg-white px-4 py-3 text-xs text-[#526075]">
                  Dự án chưa khai báo <strong>Đơn giá thu đối tác</strong>. Nếu muốn theo dõi Doanh
                  thu & Lợi nhuận gộp ước tính, vui lòng cấu hình trong mục{' '}
                  <strong>Bộ phận / Dự án & Đơn giá</strong>.
                </div>
              )}

              {/* Extra Costs CRUD Table */}
              <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE3EE] px-4 py-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#0F172A]">
                      Chi phí phát sinh dự án — Tháng {formatMonthVi(month)}
                    </h3>
                    <p className="text-xs text-[#526075]">
                      Phí tuyển dụng, xe đưa đón, nhà trọ hỗ trợ, quản lý hiện trường, bảo hộ lao động...
                    </p>
                  </div>
                  {!isLocked && (
                    <button
                      type="button"
                      onClick={() =>
                        setCostForm({
                          category: EXTRA_COST_CATEGORIES[0],
                          description: '',
                          amount: 0,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2B548E]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Thêm chi phí phát sinh
                    </button>
                  )}
                </div>

                {extraCosts.length === 0 ? (
                  <div className="px-4 py-10 text-center text-xs text-[#526075]">
                    Chưa có khoản chi phí phát sinh nào trong tháng này.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="bg-[#F5F7FA] text-[#526075]">
                          <th className="w-12 px-4 py-2.5 text-center font-semibold">STT</th>
                          <th className="px-4 py-2.5 font-semibold">Hạng mục</th>
                          <th className="px-4 py-2.5 font-semibold">Diễn giải</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Số tiền (₫)</th>
                          {!isLocked && (
                            <th className="w-24 px-4 py-2.5 text-right font-semibold">Thao tác</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EEF3EF]">
                        {extraCosts.map((c, idx) => (
                          <tr key={c.id} className="hover:bg-[#F5F7FA]">
                            <td className="tabular-nums px-4 py-2.5 text-center text-[#526075]">
                              {idx + 1}
                            </td>
                            <td className="px-4 py-2.5 font-semibold text-[#0F172A]">
                              {c.category}
                            </td>
                            <td className="px-4 py-2.5 text-[#526075]">
                              {c.description || '—'}
                            </td>
                            <td className="tabular-nums px-4 py-2.5 text-right font-semibold text-[#0F172A]">
                              {formatVnd(c.amount)}
                            </td>
                            {!isLocked && (
                              <td className="px-4 py-2.5 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCostForm({
                                        id: c.id,
                                        category: c.category,
                                        description: c.description,
                                        amount: c.amount,
                                      })
                                    }
                                    title="Sửa"
                                    className="rounded p-1 text-[#526075] hover:bg-[#EBF2FA] hover:text-[#1B365D]"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteCostTarget(c)}
                                    title="Xóa"
                                    className="rounded p-1 text-[#526075] hover:bg-[#FFF1E8] hover:text-[#C2410C]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-[#1B365D] bg-[#EBF2FA] font-bold text-[#0F172A]">
                          <td colSpan={3} className="px-4 py-2.5 text-right">
                            Tổng chi phí phát sinh:
                          </td>
                          <td className="tabular-nums px-4 py-2.5 text-right text-[#1B365D]">
                            {formatVnd(costSummary.totalExtraCosts)}
                          </td>
                          {!isLocked && <td />}
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Formula Explanation Drawer */}
      <Drawer
        open={Boolean(drawerRow)}
        title="Diễn giải công thức lương"
        subtitle={
          drawerRow
            ? `${drawerRow.worker.workerCode} — ${drawerRow.worker.fullName}${
                drawerRow.assignment.factoryCardCode
                  ? ` (Thẻ: ${drawerRow.assignment.factoryCardCode})`
                  : ''
              } · Tháng ${formatMonthVi(month)}`
            : ''
        }
        onClose={() => setDrawerWorkerId(null)}
        footer={
          drawerRow ? (
            <>
              <button
                type="button"
                onClick={() => setDrawerWorkerId(null)}
                className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={loadingPayslip}
                onClick={() => void handlePreviewPayslip(drawerRow.worker.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
              >
                <Eye className="h-3.5 w-3.5" />
                Xem / Xuất Phiếu lương
              </button>
            </>
          ) : undefined
        }
      >
        {drawerRow && (() => {
          const r = drawerRow.result;
          const incomeLines = r.explanations.filter((l) => l.category === 'income');
          const deductionLines = r.explanations.filter((l) => l.category === 'deduction');
          const infoLines = r.explanations.filter((l) => l.category === 'info');
          const rawNet = r.grossPay - r.totalDeductions;
          const isRound1000 = settings?.roundingStep === 1000;
          const hasRoundingDiff = isRound1000 && Math.abs(r.netPay - rawNet) > 0;
          const unit = r.calcMode === 'hourly' ? 'h' : 'ca';

          return (
            <div className="space-y-4 text-xs">
              {drawerRow.isFromSnapshot && (
                <div className="flex items-center gap-2 rounded-lg border border-[#B45309]/25 bg-[#FEF6E6] px-3 py-2 text-[#92400E]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {isLocked
                      ? 'Đang hiển thị số liệu bất biến từ bản chụp chốt kỳ.'
                      : 'Đang giữ đơn giá từ bản chụp chốt kỳ cũ (chưa bấm cập nhật lại đơn giá).'}
                  </span>
                </div>
              )}

              {/* Quantity & Rate strip */}
              <div className="grid grid-cols-3 gap-2 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-3 sm:grid-cols-6">
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">Nguồn</div>
                  <div className="font-bold text-[#1B365D]">
                    {drawerRow.source === 'reconciliation' ? 'Đối chiếu' : 'Nội bộ'}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">Ngày ({unit})</div>
                  <div className="tabular-nums font-semibold text-[#0F172A]">
                    {formatNumberVi(r.dayQty)}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">Đêm ({unit})</div>
                  <div className="tabular-nums font-semibold text-[#B45309]">
                    {formatNumberVi(r.nightQty)}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">Ngày làm</div>
                  <div className="tabular-nums font-semibold text-[#0F172A]">
                    {formatNumberVi(r.workDaysCount)}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">Ca đêm</div>
                  <div className="tabular-nums font-semibold text-[#0F172A]">
                    {formatNumberVi(r.nightShiftCount)}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">OT (h)</div>
                  <div className="tabular-nums font-semibold text-[#E85D1A]">
                    {formatNumberVi(r.otNormal + r.otWeekend + r.otHoliday)}
                  </div>
                </div>
              </div>

              {/* Income */}
              <section className="overflow-hidden rounded-xl border border-[#DCE3EE]">
                <div className="flex items-center justify-between border-b border-[#DCE3EE] bg-[#EBF2FA] px-3.5 py-2 font-bold text-[#1B365D]">
                  <span>Các khoản thu nhập</span>
                  <span className="tabular-nums">{formatVnd(r.grossPay)}</span>
                </div>
                <div className="divide-y divide-[#EEF3EF] bg-white">
                  {incomeLines.map((line, i) => (
                    <div key={i} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0F172A]">{line.label}</div>
                        <div className="mt-0.5 text-[11px] text-[#526075]">{line.formula}</div>
                      </div>
                      <div className="tabular-nums shrink-0 font-semibold text-[#0F172A]">
                        {formatVnd(line.amount)}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Deductions */}
              <section className="overflow-hidden rounded-xl border border-[#DCE3EE]">
                <div className="flex items-center justify-between border-b border-[#DCE3EE] bg-[#FFF1E8] px-3.5 py-2 font-bold text-[#C2410C]">
                  <span>Các khoản khấu trừ & tạm ứng</span>
                  <span className="tabular-nums">{formatVnd(r.totalDeductions)}</span>
                </div>
                {deductionLines.length === 0 ? (
                  <p className="bg-white px-3.5 py-3 text-[#526075]">
                    Không có khoản khấu trừ nào trong kỳ này.
                  </p>
                ) : (
                  <div className="divide-y divide-[#EEF3EF] bg-white">
                    {deductionLines.map((line, i) => (
                      <div key={i} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#0F172A]">{line.label}</div>
                          <div className="mt-0.5 text-[11px] text-[#526075]">{line.formula}</div>
                        </div>
                        <div className="tabular-nums shrink-0 font-semibold text-[#C2410C]">
                          −{formatVnd(line.amount)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Info notes */}
              {infoLines.length > 0 && (
                <section className="space-y-1 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] px-3.5 py-2.5 text-[11px] text-[#526075]">
                  {infoLines.map((line, i) => (
                    <div key={i}>
                      <strong className="text-[#0F172A]">{line.label}:</strong> {line.formula}
                    </div>
                  ))}
                </section>
              )}

              {/* Net Pay Box */}
              <div className="rounded-xl border-2 border-[#1B365D]/25 bg-[#F4FAF6] p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-bold text-[#0F172A]">Thực lĩnh cuối cùng</span>
                  <span className="tabular-nums text-xl font-bold text-[#1B365D]">
                    {formatVnd(r.netPay)}
                  </span>
                </div>
                {isRound1000 && (
                  <p className="mt-2 rounded-lg border border-[#B45309]/25 bg-[#FEF6E6] px-2.5 py-1.5 text-[11px] text-[#92400E]">
                    Quy tắc làm tròn hiện hành: <strong>1.000 ₫</strong>.
                    {hasRoundingDiff ? (
                      <>
                        {' '}Tổng trước làm tròn là{' '}
                        <strong className="tabular-nums">{formatVnd(rawNet)}</strong>, chênh lệch làm
                        tròn{' '}
                        <strong className="tabular-nums">
                          {r.netPay - rawNet > 0 ? '+' : ''}
                          {formatVnd(r.netPay - rawNet)}
                        </strong>
                        .
                      </>
                    ) : (
                      ' Không phát sinh chênh lệch làm tròn ở phiếu này.'
                    )}
                  </p>
                )}
              </div>
            </div>
          );
        })()}
      </Drawer>

      {/* Payslip Preview Modal */}
      <Modal
        open={Boolean(payslipPreview)}
        title="Xem trước phiếu lương"
        subtitle={
          payslipPreview
            ? `${payslipPreview.personCode} — ${payslipPreview.fullName} · Tháng ${formatMonthVi(payslipPreview.month)}`
            : ''
        }
        onClose={() => setPayslipPreview(null)}
        size="lg"
        footer={
          payslipPreview ? (
            <>
              <button
                type="button"
                onClick={() => setPayslipPreview(null)}
                className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                Đóng
              </button>
              {drawerRow && (
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleExportPayslipPdf(drawerRow.worker.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  {exportingPdf ? 'Đang xuất...' : 'Xuất PDF'}
                </button>
              )}
            </>
          ) : undefined
        }
      >
        {payslipPreview && (
          <div className="space-y-4 rounded-xl border border-[#C5D0E0] bg-white p-6 text-xs text-[#0F172A]">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-[#1B365D] pb-3">
              <div>
                <div className="text-sm font-bold text-[#1B365D] uppercase">
                  {payslipPreview.company.name}
                </div>
                {payslipPreview.company.address && (
                  <div className="mt-0.5 text-[11px] text-[#526075]">
                    {payslipPreview.company.address}
                  </div>
                )}
              </div>
              <div className="text-right">
                <div className="text-base font-bold text-[#0F172A]">
                  PHIẾU LƯƠNG THÁNG {formatMonthVi(payslipPreview.month)}
                </div>
                <div className="text-[11px] text-[#526075]">
                  Ngày xuất: {payslipPreview.exportedAt}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
              <div>
                <span className="text-[#526075]">Mã NV:</span>{' '}
                <strong>{payslipPreview.personCode}</strong>
              </div>
              {payslipPreview.factoryCardCode && (
                <div>
                  <span className="text-[#526075]">Mã thẻ NM:</span>{' '}
                  <strong>{payslipPreview.factoryCardCode}</strong>
                </div>
              )}
              <div>
                <span className="text-[#526075]">Họ tên:</span>{' '}
                <strong>{payslipPreview.fullName}</strong>
              </div>
              <div className="col-span-2">
                <span className="text-[#526075]">Dự án:</span>{' '}
                <strong>{payslipPreview.departmentOrProject}</strong>
              </div>
              {payslipPreview.bankAccount && (
                <div className="col-span-2 sm:col-span-3">
                  <span className="text-[#526075]">Ngân hàng:</span>{' '}
                  <strong className="tabular-nums">
                    {payslipPreview.bankAccount}{' '}
                    {payslipPreview.bankName ? `(${payslipPreview.bankName})` : ''}
                  </strong>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 rounded-lg bg-[#F5F7FA] px-3 py-2 text-[11px]">
              {payslipPreview.attendanceLines.map((item, idx) => (
                <span key={idx} className="mr-3">
                  <span className="text-[#526075]">{item.label}:</span>{' '}
                  <strong className="tabular-nums">{item.value}</strong>
                </span>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="overflow-hidden rounded-lg border border-[#DCE3EE]">
                <div className="bg-[#EBF2FA] px-3 py-1.5 font-semibold text-[#1B365D]">
                  Thu nhập ({formatVnd(payslipPreview.grossPay)})
                </div>
                <div className="divide-y divide-[#EEF3EF]">
                  {payslipPreview.incomeLines.map((l, i) => (
                    <div key={i} className="flex justify-between gap-2 px-3 py-1.5">
                      <span>{l.label}</span>
                      <span className="tabular-nums font-medium">{formatVnd(l.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="overflow-hidden rounded-lg border border-[#DCE3EE]">
                <div className="bg-[#FFF1E8] px-3 py-1.5 font-semibold text-[#C2410C]">
                  Khấu trừ ({formatVnd(payslipPreview.totalDeductions)})
                </div>
                <div className="divide-y divide-[#EEF3EF]">
                  {payslipPreview.deductionLines.length === 0 ? (
                    <div className="px-3 py-2 text-[#526075]">Không phát sinh khấu trừ.</div>
                  ) : (
                    payslipPreview.deductionLines.map((l, i) => (
                      <div key={i} className="flex justify-between gap-2 px-3 py-1.5">
                        <span>{l.label}</span>
                        <span className="tabular-nums font-medium">{formatVnd(l.amount)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="rounded-lg bg-[#1B365D] px-4 py-3 text-white">
              <div className="flex items-center justify-between">
                <span className="font-semibold">THỰC LĨNH</span>
                <span className="tabular-nums text-lg font-bold">
                  {formatVnd(payslipPreview.netPay)}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-white/85 italic">
                Bằng chữ: {payslipPreview.netPayWords}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Extra Cost Form Modal */}
      <Modal
        open={Boolean(costForm)}
        title={costForm?.id ? 'Sửa chi phí phát sinh' : 'Thêm chi phí phát sinh dự án'}
        subtitle={`${selectedProject?.code ?? ''} — ${selectedProject?.name ?? ''} · Tháng ${formatMonthVi(month)}`}
        onClose={() => {
          if (!savingCost) setCostForm(null);
        }}
        size="sm"
        footer={
          <>
            <button
              type="button"
              disabled={savingCost}
              onClick={() => setCostForm(null)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={savingCost}
              onClick={() => void handleSaveExtraCost()}
              className="rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-50"
            >
              {savingCost ? 'Đang lưu...' : costForm?.id ? 'Cập nhật' : 'Thêm chi phí'}
            </button>
          </>
        }
      >
        {costForm && (
          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-semibold text-[#526075]">
                Hạng mục <span className="text-[#C2410C]">*</span>
              </label>
              <input
                type="text"
                list="extra-cost-categories"
                value={costForm.category}
                onChange={(e) => setCostForm({ ...costForm, category: e.target.value })}
                placeholder="Chọn hoặc nhập hạng mục..."
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D]"
              />
              <datalist id="extra-cost-categories">
                {EXTRA_COST_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="mb-1 block font-semibold text-[#526075]">
                Số tiền (VND) <span className="text-[#C2410C]">*</span>
              </label>
              <MoneyInput
                value={costForm.amount}
                onChange={(val) => setCostForm({ ...costForm, amount: val })}
                placeholder="0"
              />
            </div>

            <div>
              <label className="mb-1 block font-semibold text-[#526075]">Diễn giải</label>
              <textarea
                rows={2}
                value={costForm.description}
                onChange={(e) => setCostForm({ ...costForm, description: e.target.value })}
                placeholder="Ví dụ: Hỗ trợ xe đưa đón tuyến Bắc Ninh..."
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D]"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Extra Cost Confirm */}
      <ConfirmDialog
        open={Boolean(deleteCostTarget)}
        title="Xóa chi phí phát sinh"
        message={
          deleteCostTarget ? (
            <p>
              Bạn có chắc chắn muốn xóa khoản{' '}
              <strong>{deleteCostTarget.category}</strong> (
              <strong className="tabular-nums text-[#C2410C]">
                {formatVnd(deleteCostTarget.amount)}
              </strong>
              )?
            </p>
          ) : null
        }
        confirmLabel="Xóa"
        tone="danger"
        loading={busyAction === 'delete-cost'}
        onConfirm={() => void handleDeleteExtraCost()}
        onCancel={() => setDeleteCostTarget(null)}
      />

      {/* Lock Confirm */}
      <ConfirmDialog
        open={lockConfirmOpen}
        title={`Chốt kỳ lương dự án ${selectedProject?.code ?? ''} — Tháng ${formatMonthVi(month)}`}
        message={
          <div className="space-y-2">
            <p>
              Khi chốt kỳ lương, hệ thống sẽ chụp ảnh toàn bộ đơn giá, công, phụ cấp, tạm ứng và kết
              quả của <strong>{rows.length} công nhân</strong> (Tổng thực lĩnh:{' '}
              <strong className="tabular-nums text-[#1B365D]">{formatVnd(totals.net)}</strong>
              {costSummary ? (
                <>
                  , Tổng chi phí DA:{' '}
                  <strong className="tabular-nums">{formatVnd(costSummary.totalProjectCost)}</strong>
                </>
              ) : null}
              ).
            </p>
            <p className="text-xs text-[#526075]">
              Chấm công, đối chiếu, tạm ứng, chi phí phát sinh và bảng lương tháng này của dự án sẽ
              chuyển sang chỉ đọc để đảm bảo dữ liệu lịch sử bất biến.
            </p>
          </div>
        }
        confirmLabel="Xác nhận chốt kỳ"
        tone="primary"
        loading={busyAction === 'lock'}
        onConfirm={() => void handleLockPeriod()}
        onCancel={() => setLockConfirmOpen(false)}
      />

      {/* Unlock Confirm */}
      <ConfirmDialog
        open={unlockConfirmOpen}
        title={`Mở khóa kỳ lương dự án ${selectedProject?.code ?? ''} — Tháng ${formatMonthVi(month)}`}
        message={
          <div className="space-y-2">
            <p>Mở khóa để điều chỉnh sai sót (ví dụ chấm công, đối chiếu hoặc chi phí phát sinh).</p>
            <p className="rounded-lg border border-[#B45309]/25 bg-[#FEF6E6] px-3 py-2 text-xs text-[#92400E]">
              <strong>An toàn lịch sử:</strong> Đơn giá dự án và đơn giá ghi đè cá nhân vẫn giữ nguyên
              từ bản chụp chốt kỳ cũ — không tự động áp lại đơn giá mới.
            </p>
          </div>
        }
        confirmLabel="Mở khóa kỳ lương"
        tone="warning"
        loading={busyAction === 'unlock'}
        onConfirm={() => void handleUnlockPeriod()}
        onCancel={() => setUnlockConfirmOpen(false)}
      />

      {/* Refresh Rates Confirm */}
      <ConfirmDialog
        open={refreshRatesConfirmOpen}
        title="Cập nhật lại đơn giá từ hồ sơ hiện tại"
        message={
          <div className="space-y-2">
            <p>
              Thao tác này sẽ xóa bản chụp đơn giá cũ của dự án{' '}
              <strong>{selectedProject?.name}</strong> (Tháng {formatMonthVi(month)}) và tính lại toàn
              bộ bảng lương + lợi nhuận theo bộ đơn giá dự án, ghi đè cá nhân và tham số Cài đặt hiện
              hành.
            </p>
            <p className="text-xs text-[#C2410C]">
              Chỉ thực hiện nếu bạn chắc chắn muốn tính lại theo đơn giá mới.
            </p>
          </div>
        }
        confirmLabel="Cập nhật lại đơn giá"
        tone="danger"
        loading={busyAction === 'refresh-rates'}
        onConfirm={() => void handleRefreshRates()}
        onCancel={() => setRefreshRatesConfirmOpen(false)}
      />
    </div>
  );
}
