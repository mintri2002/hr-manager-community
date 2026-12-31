import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FilePlus2,
  Info,
  Pencil,
  RefreshCw,
  Save,
  Search,
  XCircle,
} from 'lucide-react';
import { countWorkingDaysInRange } from '../../shared/date-utils';
import type {
  AnnualLeaveBalance,
  AppSettings,
  LeaveApprovalConflictInfo,
  LeaveConflictStrategy,
  LeaveRequest,
  LeaveSession,
  LeaveStatus,
  LeaveType,
  OfficeEmployee,
} from '../../shared/types';
import {
  ConfirmDialog,
  EmptyState,
  Modal,
  StatusBadge,
  useToast,
} from '../components/ui';
import {
  formatDateVi,
  formatNumberVi,
  getErrorMessage,
} from '../lib/format';

export interface AnnualLeavePageProps {
  month: string;
}

type ActiveTab = 'balances' | 'requests';

interface BalanceDraft {
  carryOverDays: number;
  annualQuotaDays: number;
  adjustmentDays: number;
  adjustmentNote: string;
}

interface LeaveFormState {
  id?: number;
  employeeId: number;
  leaveType: LeaveType;
  otherRegimePaid: boolean;
  startDate: string;
  endDate: string;
  session: LeaveSession;
  reason: string;
}

const LEAVE_STATUS_META: Record<
  LeaveStatus,
  { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  pending: { label: 'Chờ duyệt', tone: 'warning' },
  approved: { label: 'Đã duyệt', tone: 'success' },
  rejected: { label: 'Từ chối', tone: 'danger' },
  cancelled: { label: 'Đã hủy', tone: 'neutral' },
};

const SESSION_LABEL: Record<LeaveSession, string> = {
  full: 'Cả ngày',
  morning: 'Buổi sáng',
  afternoon: 'Buổi chiều',
};

function leaveTypeBadge(req: LeaveRequest): { label: string; tone: 'brand' | 'danger' | 'warning' | 'neutral' } {
  if (req.leaveType === 'annual') return { label: 'Phép năm (P)', tone: 'brand' };
  if (req.leaveType === 'unpaid') return { label: 'Không lương (KL)', tone: 'danger' };
  if (req.otherRegimePaid) return { label: 'Chế độ có lương (CD)', tone: 'warning' };
  return { label: 'Chế độ K/lương (KL)', tone: 'neutral' };
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function AnnualLeavePage({ month }: AnnualLeavePageProps): React.ReactElement {
  const toast = useToast();
  const [tab, setTab] = useState<ActiveTab>('balances');
  const [year, setYear] = useState<number>(() => Number(month.slice(0, 4)) || new Date().getFullYear());

  useEffect(() => {
    const monthYear = Number(month.slice(0, 4));
    if (Number.isFinite(monthYear) && monthYear >= 2000) {
      setYear(monthYear);
    }
  }, [month]);

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [employees, setEmployees] = useState<OfficeEmployee[]>([]);
  const [balances, setBalances] = useState<AnnualLeaveBalance[]>([]);
  const [balanceDrafts, setBalanceDrafts] = useState<Map<number, BalanceDraft>>(new Map());
  const [savingEmpId, setSavingEmpId] = useState<number | null>(null);

  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Filters
  const [balanceSearch, setBalanceSearch] = useState('');
  const [reqStatusFilter, setReqStatusFilter] = useState<LeaveStatus | 'all'>('all');
  const [reqEmpFilter, setReqEmpFilter] = useState<number | 'all'>('all');

  // Create/Edit Request modal
  const [reqModalOpen, setReqModalOpen] = useState(false);
  const [reqForm, setReqForm] = useState<LeaveFormState>({
    employeeId: 0,
    leaveType: 'annual',
    otherRegimePaid: true,
    startDate: todayIso(),
    endDate: todayIso(),
    session: 'full',
    reason: '',
  });
  const [savingReq, setSavingReq] = useState(false);

  // Approve modal
  const [approveTarget, setApproveTarget] = useState<LeaveRequest | null>(null);
  const [approvePreview, setApprovePreview] = useState<LeaveApprovalConflictInfo | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [conflictStrategy, setConflictStrategy] = useState<LeaveConflictStrategy>('overwrite');
  const [overdraftConfirmed, setOverdraftConfirmed] = useState(false);
  const [approving, setApproving] = useState(false);

  // Reject / Cancel dialogs
  const [rejectTarget, setRejectTarget] = useState<LeaveRequest | null>(null);
  const [cancelTarget, setCancelTarget] = useState<LeaveRequest | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [loadedSettings, loadedEmps, loadedBalances, loadedReqs] = await Promise.all([
        window.hrApi.getSettings(),
        window.hrApi.listOfficeEmployees({ status: 'all' }),
        window.hrApi.listAnnualLeaveBalances(year),
        window.hrApi.listLeaveRequests({ year }),
      ]);
      setSettings(loadedSettings);
      setEmployees(loadedEmps);
      setBalances(loadedBalances);
      setBalanceDrafts(new Map());
      setRequests(loadedReqs);
    } catch (err) {
      toast.error(`Không thể tải dữ liệu phép năm: ${getErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  }, [toast, year]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredBalances = useMemo(() => {
    const q = balanceSearch.trim().toLowerCase();
    if (!q) return balances;
    return balances.filter((b) =>
      [b.employeeCode, b.employeeName, b.department].join(' ').toLowerCase().includes(q),
    );
  }, [balances, balanceSearch]);

  const filteredRequests = useMemo(() => {
    return requests.filter((r) => {
      if (reqStatusFilter !== 'all' && r.status !== reqStatusFilter) return false;
      if (reqEmpFilter !== 'all' && r.employeeId !== reqEmpFilter) return false;
      return true;
    });
  }, [requests, reqStatusFilter, reqEmpFilter]);

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'pending').length,
    [requests],
  );

  const getDraft = (bal: AnnualLeaveBalance): BalanceDraft => {
    return (
      balanceDrafts.get(bal.employeeId) ?? {
        carryOverDays: bal.carryOverDays,
        annualQuotaDays: bal.annualQuotaDays,
        adjustmentDays: bal.adjustmentDays,
        adjustmentNote: bal.adjustmentNote,
      }
    );
  };

  const updateDraft = (bal: AnnualLeaveBalance, patch: Partial<BalanceDraft>) => {
    setBalanceDrafts((curr) => {
      const next = new Map(curr);
      const base = curr.get(bal.employeeId) ?? {
        carryOverDays: bal.carryOverDays,
        annualQuotaDays: bal.annualQuotaDays,
        adjustmentDays: bal.adjustmentDays,
        adjustmentNote: bal.adjustmentNote,
      };
      next.set(bal.employeeId, { ...base, ...patch });
      return next;
    });
  };

  const saveBalanceRow = async (bal: AnnualLeaveBalance) => {
    const draft = getDraft(bal);
    setSavingEmpId(bal.employeeId);
    try {
      const saved = await window.hrApi.saveAnnualLeaveBalance({
        employeeId: bal.employeeId,
        year,
        carryOverDays: draft.carryOverDays,
        annualQuotaDays: draft.annualQuotaDays,
        adjustmentDays: draft.adjustmentDays,
        adjustmentNote: draft.adjustmentNote.trim(),
      });
      setBalances((prev) => prev.map((b) => (b.employeeId === bal.employeeId ? saved : b)));
      setBalanceDrafts((curr) => {
        const next = new Map(curr);
        next.delete(bal.employeeId);
        return next;
      });
      toast.success(`Đã lưu quỹ phép năm ${year} cho ${bal.employeeName ?? bal.employeeCode}.`);
    } catch (err) {
      toast.error(`Không thể lưu quỹ phép năm: ${getErrorMessage(err)}`);
    } finally {
      setSavingEmpId(null);
    }
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const res = await window.hrApi.exportReportExcel({ type: 'annual_leave', year });
      if (res.cancelled) return;
      if (res.ok) toast.success(`Đã xuất Excel sổ phép năm ${year}.`);
      else toast.error(res.message ?? 'Xuất Excel thất bại.');
    } catch (err) {
      toast.error(`Lỗi xuất Excel: ${getErrorMessage(err)}`);
    } finally {
      setExporting(false);
    }
  };

  const openCreateRequest = () => {
    const defaultEmp =
      employees.find((e) => e.status === 'active' || e.status === 'probation')?.id ??
      employees[0]?.id ??
      0;
    const today = todayIso();
    setReqForm({
      employeeId: defaultEmp,
      leaveType: 'annual',
      otherRegimePaid: true,
      startDate: today,
      endDate: today,
      session: 'full',
      reason: '',
    });
    setReqModalOpen(true);
  };

  const openEditRequest = (req: LeaveRequest) => {
    setReqForm({
      id: req.id,
      employeeId: req.employeeId,
      leaveType: req.leaveType,
      otherRegimePaid: req.otherRegimePaid,
      startDate: req.startDate,
      endDate: req.endDate,
      session: req.session,
      reason: req.reason,
    });
    setReqModalOpen(true);
  };

  const livePreviewWorkingDays = useMemo(() => {
    const schedule = settings?.workSchedule ?? 'mon_sat';
    const dates = countWorkingDaysInRange(reqForm.startDate, reqForm.endDate, schedule);
    const weight = reqForm.session === 'full' ? 1 : 0.5;
    return { count: dates.length, totalDays: dates.length * weight };
  }, [reqForm.startDate, reqForm.endDate, reqForm.session, settings?.workSchedule]);

  const handleSaveRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqForm.employeeId) {
      toast.warning('Vui lòng chọn nhân viên.');
      return;
    }
    if (!reqForm.startDate || !reqForm.endDate) {
      toast.warning('Vui lòng chọn ngày bắt đầu và ngày kết thúc.');
      return;
    }
    if (reqForm.startDate > reqForm.endDate) {
      toast.warning('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
      return;
    }
    if (livePreviewWorkingDays.count === 0) {
      toast.warning('Khoảng ngày đã chọn không có ngày làm việc nào theo lịch hiện tại.');
      return;
    }

    setSavingReq(true);
    try {
      await window.hrApi.saveLeaveRequest({
        id: reqForm.id,
        employeeId: reqForm.employeeId,
        leaveType: reqForm.leaveType,
        otherRegimePaid: reqForm.leaveType === 'other_regime' ? reqForm.otherRegimePaid : false,
        startDate: reqForm.startDate,
        endDate: reqForm.endDate,
        session: reqForm.session,
        totalDays: livePreviewWorkingDays.totalDays,
        reason: reqForm.reason.trim(),
      });
      toast.success(reqForm.id ? 'Đã cập nhật đơn nghỉ phép.' : 'Đã tạo đơn nghỉ phép mới.');
      setReqModalOpen(false);
      await loadData();
    } catch (err) {
      toast.error(`Không thể lưu đơn nghỉ phép: ${getErrorMessage(err)}`);
    } finally {
      setSavingReq(false);
    }
  };

  const openApproveModal = async (req: LeaveRequest) => {
    setApproveTarget(req);
    setApprovePreview(null);
    setConflictStrategy('overwrite');
    setOverdraftConfirmed(false);
    setLoadingPreview(true);
    try {
      const preview = await window.hrApi.previewApproveLeave(req.id);
      setApprovePreview(preview);
    } catch (err) {
      toast.error(`Không thể kiểm tra xung đột đơn phép: ${getErrorMessage(err)}`);
      setApproveTarget(null);
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleConfirmApprove = async () => {
    if (!approveTarget || !approvePreview) return;
    if (approvePreview.exceedsQuota && !overdraftConfirmed) {
      toast.warning('Vui lòng đánh dấu xác nhận cho phép ứng phép vượt quỹ.');
      return;
    }
    setApproving(true);
    try {
      await window.hrApi.approveLeaveRequest(approveTarget.id, conflictStrategy);
      toast.success(
        `Đã duyệt đơn nghỉ phép của ${approveTarget.employeeName ?? `#${approveTarget.employeeId}`} và đồng bộ sang bảng chấm công.`,
      );
      setApproveTarget(null);
      setApprovePreview(null);
      await loadData();
    } catch (err) {
      toast.error(`Không thể duyệt đơn nghỉ phép: ${getErrorMessage(err)}`);
    } finally {
      setApproving(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    setActionBusy(true);
    try {
      await window.hrApi.rejectLeaveRequest(rejectTarget.id);
      toast.success('Đã từ chối đơn nghỉ phép.');
      setRejectTarget(null);
      await loadData();
    } catch (err) {
      toast.error(`Không thể từ chối đơn: ${getErrorMessage(err)}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setActionBusy(true);
    try {
      await window.hrApi.cancelLeaveRequest(cancelTarget.id);
      toast.success('Đã hủy đơn nghỉ phép và gỡ các ký hiệu liên quan trên bảng công.');
      setCancelTarget(null);
      await loadData();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-4">
      {/* Header: Tabs + Year Switcher + Export */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-[#DCE3EE] bg-white p-1">
          <button
            type="button"
            onClick={() => setTab('balances')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'balances'
                ? 'bg-[#1B365D] text-white shadow-sm'
                : 'text-[#526075] hover:bg-[#F5F7FA] hover:text-[#0F172A]'
            }`}
          >
            Quỹ phép năm
          </button>
          <button
            type="button"
            onClick={() => setTab('requests')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'requests'
                ? 'bg-[#1B365D] text-white shadow-sm'
                : 'text-[#526075] hover:bg-[#F5F7FA] hover:text-[#0F172A]'
            }`}
          >
            Đơn nghỉ phép
            {pendingCount > 0 && (
              <span
                className={`tabular-nums rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  tab === 'requests'
                    ? 'bg-[#F4A11A] text-[#0F1F3D]'
                    : 'bg-[#FEF6E6] text-[#B45309]'
                }`}
              >
                {pendingCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-[#DCE3EE] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setYear((y) => y - 1)}
              aria-label="Năm trước"
              className="rounded-md p-1.5 text-[#526075] hover:bg-[#F5F7FA] hover:text-[#0F172A]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="tabular-nums px-2.5 text-xs font-bold text-[#1B365D]">Năm {year}</span>
            <button
              type="button"
              onClick={() => setYear((y) => y + 1)}
              aria-label="Năm sau"
              className="rounded-md p-1.5 text-[#526075] hover:bg-[#F5F7FA] hover:text-[#0F172A]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F5F7FA]"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#1B365D] ${loading ? 'animate-spin' : ''}`} />
            Tải lại
          </button>

          {tab === 'balances' ? (
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportExcel()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B365D]/30 bg-[#EBF2FA] px-3 py-2 text-xs font-semibold text-[#1B365D] hover:bg-[#D5ECDE] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Xuất Excel sổ phép năm
            </button>
          ) : (
            <button
              type="button"
              disabled={employees.length === 0}
              onClick={openCreateRequest}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#2B548E] disabled:opacity-50"
            >
              <FilePlus2 className="h-4 w-4" />
              Tạo đơn nghỉ phép
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: BALANCES */}
      {tab === 'balances' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#2B548E]/20 bg-[#EBF2FA]/70 px-4 py-2.5 text-xs text-[#0F172A]">
            <div className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1B365D]" />
              <span>
                <strong>Nguyên tắc một nguồn dữ liệu:</strong> Số ngày <strong>Đã dùng</strong> luôn
                được tính trực tiếp từ ký hiệu <strong>P (1,0)</strong> và <strong>P/2 (0,5)</strong>{' '}
                trên Bảng chấm công văn phòng năm {year} (chỉ đọc, không trừ phép hai lần).
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-[#DCE3EE] bg-white p-3">
            <div className="relative max-w-md flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#526075]" />
              <input
                type="text"
                value={balanceSearch}
                onChange={(e) => setBalanceSearch(e.target.value)}
                placeholder="Tìm theo mã NV, họ tên, phòng ban..."
                className="w-full rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] py-1.5 pr-3 pl-9 text-xs outline-none focus:border-[#1B365D] focus:bg-white"
              />
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
            {loading && balances.length === 0 ? (
              <div className="flex h-48 items-center justify-center gap-2 text-sm text-[#526075]">
                <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
                Đang tải quỹ phép năm {year}...
              </div>
            ) : filteredBalances.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon={<CalendarDays className="h-5 w-5" />}
                  title="Chưa có dữ liệu quỹ phép năm"
                  description="Hãy thêm nhân viên ở màn hình Nhân sự hành chính để quản lý phép năm."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE3EE] bg-[#F5F7FA] text-left text-[11px] font-semibold text-[#526075]">
                      <th className="whitespace-nowrap px-3.5 py-3">Mã NV</th>
                      <th className="min-w-[170px] px-3.5 py-3">Họ tên & Phòng ban</th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">Phép tồn</th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">Định mức năm</th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">Điều chỉnh (+/-)</th>
                      <th className="min-w-[180px] px-2.5 py-3">Ghi chú điều chỉnh</th>
                      <th className="whitespace-nowrap px-3 py-3 text-right">Tổng quỹ</th>
                      <th className="whitespace-nowrap px-3 py-3 text-right">Đã dùng</th>
                      <th className="whitespace-nowrap px-3 py-3 text-right">Còn lại</th>
                      <th className="whitespace-nowrap px-3 py-3 text-center">Lưu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EF]">
                    {filteredBalances.map((bal) => {
                      const draft = getDraft(bal);
                      const isDirty = balanceDrafts.has(bal.employeeId);
                      const totalQuota =
                        draft.carryOverDays + draft.annualQuotaDays + draft.adjustmentDays;
                      const remaining = totalQuota - bal.usedDays;
                      return (
                        <tr
                          key={bal.employeeId}
                          className={`hover:bg-[#F5F7FA] ${isDirty ? 'bg-[#FFFDF5]' : ''}`}
                        >
                          <td className="tabular-nums whitespace-nowrap px-3.5 py-2.5 font-semibold text-[#1B365D]">
                            {bal.employeeCode}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="font-semibold text-[#0F172A]">{bal.employeeName}</div>
                            <div className="text-[11px] text-[#526075]">
                              {bal.department || '—'}
                            </div>
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="number"
                              step="0.5"
                              value={draft.carryOverDays}
                              onChange={(e) =>
                                updateDraft(bal, {
                                  carryOverDays: Number.parseFloat(e.target.value) || 0,
                                })
                              }
                              className="tabular-nums w-20 rounded-lg border border-[#DCE3EE] bg-white px-2 py-1 text-right text-xs outline-none focus:border-[#1B365D]"
                            />
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              value={draft.annualQuotaDays}
                              onChange={(e) =>
                                updateDraft(bal, {
                                  annualQuotaDays: Number.parseFloat(e.target.value) || 0,
                                })
                              }
                              className="tabular-nums w-20 rounded-lg border border-[#DCE3EE] bg-white px-2 py-1 text-right text-xs outline-none focus:border-[#1B365D]"
                            />
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="number"
                              step="0.5"
                              value={draft.adjustmentDays}
                              onChange={(e) =>
                                updateDraft(bal, {
                                  adjustmentDays: Number.parseFloat(e.target.value) || 0,
                                })
                              }
                              className="tabular-nums w-20 rounded-lg border border-[#DCE3EE] bg-white px-2 py-1 text-right text-xs outline-none focus:border-[#1B365D]"
                            />
                          </td>
                          <td className="px-2.5 py-2">
                            <input
                              type="text"
                              value={draft.adjustmentNote}
                              onChange={(e) =>
                                updateDraft(bal, { adjustmentNote: e.target.value })
                              }
                              placeholder="Lý do điều chỉnh..."
                              className="w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1 text-xs outline-none focus:border-[#1B365D]"
                            />
                          </td>
                          <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right font-bold text-[#0F172A]">
                            {formatNumberVi(totalQuota)}
                          </td>
                          <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right">
                            <span
                              title="Tổng hợp tự động từ ô P và P/2 trên bảng công"
                              className="inline-flex rounded-full bg-[#EFF6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#1D4ED8]"
                            >
                              {formatNumberVi(bal.usedDays)}
                            </span>
                          </td>
                          <td className="tabular-nums whitespace-nowrap px-3 py-2.5 text-right font-bold">
                            <span
                              className={
                                remaining < 0
                                  ? 'text-[#C2410C]'
                                  : remaining === 0
                                    ? 'text-[#526075]'
                                    : 'text-[#2B548E]'
                              }
                            >
                              {formatNumberVi(remaining)}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-center">
                            <button
                              type="button"
                              disabled={!isDirty || savingEmpId === bal.employeeId}
                              onClick={() => void saveBalanceRow(bal)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                                isDirty
                                  ? 'bg-[#1B365D] text-white hover:bg-[#2B548E]'
                                  : 'bg-[#F1F5F9] text-[#94A3B8]'
                              }`}
                            >
                              <Save className="h-3 w-3" />
                              {savingEmpId === bal.employeeId ? '...' : 'Lưu'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: LEAVE REQUESTS */}
      {tab === 'requests' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#DCE3EE] bg-white p-3">
            <select
              value={reqStatusFilter}
              onChange={(e) => setReqStatusFilter(e.target.value as LeaveStatus | 'all')}
              className="rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs outline-none focus:border-[#1B365D]"
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="pending">Chờ duyệt</option>
              <option value="approved">Đã duyệt</option>
              <option value="rejected">Từ chối</option>
              <option value="cancelled">Đã hủy</option>
            </select>

            <select
              value={reqEmpFilter === 'all' ? 'all' : String(reqEmpFilter)}
              onChange={(e) =>
                setReqEmpFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
              }
              className="rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs outline-none focus:border-[#1B365D]"
            >
              <option value="all">Tất cả nhân viên</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.employeeCode} — {e.fullName}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
            {loading && requests.length === 0 ? (
              <div className="flex h-48 items-center justify-center gap-2 text-sm text-[#526075]">
                <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
                Đang tải danh sách đơn nghỉ phép năm {year}...
              </div>
            ) : filteredRequests.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon={<CalendarDays className="h-5 w-5" />}
                  title={`Chưa có đơn nghỉ phép nào trong năm ${year}`}
                  description="Tạo đơn nghỉ phép để khi duyệt, hệ thống tự động điền P, P/2, CD hoặc KL sang bảng chấm công."
                  action={
                    employees.length > 0 ? (
                      <button
                        type="button"
                        onClick={openCreateRequest}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2B548E]"
                      >
                        <FilePlus2 className="h-4 w-4" />
                        Tạo đơn đầu tiên
                      </button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE3EE] bg-[#F5F7FA] text-left text-[11px] font-semibold text-[#526075]">
                      <th className="min-w-[180px] px-4 py-3">Nhân viên</th>
                      <th className="whitespace-nowrap px-3 py-3">Loại nghỉ</th>
                      <th className="whitespace-nowrap px-3 py-3">Thời gian</th>
                      <th className="whitespace-nowrap px-3 py-3">Buổi</th>
                      <th className="whitespace-nowrap px-3 py-3 text-right">Số ngày</th>
                      <th className="min-w-[180px] px-3 py-3">Lý do</th>
                      <th className="whitespace-nowrap px-3 py-3 text-center">Trạng thái</th>
                      <th className="whitespace-nowrap px-4 py-3 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EF]">
                    {filteredRequests.map((req) => {
                      const typeBadge = leaveTypeBadge(req);
                      const statusMeta = LEAVE_STATUS_META[req.status];
                      return (
                        <tr key={req.id} className="hover:bg-[#F5F7FA]">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-[#0F172A]">
                              {req.employeeName ?? `#${req.employeeId}`}
                            </div>
                            <div className="tabular-nums text-[11px] text-[#1B365D]">
                              {req.employeeCode}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <StatusBadge label={typeBadge.label} tone={typeBadge.tone} />
                          </td>
                          <td className="tabular-nums whitespace-nowrap px-3 py-3 text-[#0F172A]">
                            {formatDateVi(req.startDate)}
                            {req.endDate !== req.startDate && (
                              <span className="text-[#526075]"> → {formatDateVi(req.endDate)}</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-[#526075]">
                            {SESSION_LABEL[req.session]}
                          </td>
                          <td className="tabular-nums whitespace-nowrap px-3 py-3 text-right font-bold text-[#0F172A]">
                            {formatNumberVi(req.totalDays)}
                          </td>
                          <td className="max-w-[260px] truncate px-3 py-3 text-[#526075]" title={req.reason}>
                            {req.reason || '—'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-center">
                            <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {req.status === 'pending' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditRequest(req)}
                                    title="Sửa đơn"
                                    className="rounded-lg p-1.5 text-[#526075] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void openApproveModal(req)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-[#1B365D] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2B548E]"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Duyệt
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRejectTarget(req)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[#C2410C]/30 bg-[#FFF1E8] px-2.5 py-1 text-[11px] font-semibold text-[#C2410C] hover:bg-[#FFE4D4]"
                                  >
                                    <XCircle className="h-3.5 w-3.5" />
                                    Từ chối
                                  </button>
                                </>
                              )}
                              {req.status === 'approved' && (
                                <button
                                  type="button"
                                  onClick={() => setCancelTarget(req)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-[11px] font-medium text-[#526075] hover:bg-[#FFF1E8] hover:text-[#C2410C]"
                                >
                                  Hủy đơn
                                </button>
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
        </div>
      )}

      {/* Create / Edit Leave Request Modal */}
      <Modal
        open={reqModalOpen}
        title={reqForm.id ? 'Chỉnh sửa đơn nghỉ phép' : 'Tạo đơn nghỉ phép mới'}
        subtitle="Ngày nghỉ tuần sẽ tự động được bỏ qua khi tính số ngày và khi đồng bộ sang bảng công"
        onClose={() => setReqModalOpen(false)}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setReqModalOpen(false)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="submit"
              form="leave-request-form"
              disabled={savingReq}
              className="rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
            >
              {savingReq ? 'Đang lưu...' : reqForm.id ? 'Lưu thay đổi' : 'Tạo đơn nghỉ'}
            </button>
          </>
        }
      >
        <form id="leave-request-form" onSubmit={handleSaveRequest} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#0F172A]">
              Nhân viên <span className="text-[#C2410C]">*</span>
            </label>
            <select
              required
              value={reqForm.employeeId}
              onChange={(e) =>
                setReqForm((prev) => ({ ...prev, employeeId: Number(e.target.value) }))
              }
              className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
            >
              <option value={0}>-- Chọn nhân viên --</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.employeeCode} — {e.fullName}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">Loại nghỉ</label>
              <select
                value={reqForm.leaveType}
                onChange={(e) =>
                  setReqForm((prev) => ({ ...prev, leaveType: e.target.value as LeaveType }))
                }
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
              >
                <option value="annual">Phép năm (ghi P / P/2, trừ quỹ phép)</option>
                <option value="unpaid">Nghỉ không lương (ghi KL)</option>
                <option value="other_regime">Chế độ khác (không trừ phép năm)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">Buổi nghỉ</label>
              <select
                value={reqForm.session}
                onChange={(e) =>
                  setReqForm((prev) => ({ ...prev, session: e.target.value as LeaveSession }))
                }
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
              >
                <option value="full">Cả ngày (1,0 ngày/ngày làm việc)</option>
                <option value="morning">Buổi sáng (0,5 ngày)</option>
                <option value="afternoon">Buổi chiều (0,5 ngày)</option>
              </select>
            </div>
          </div>

          {reqForm.leaveType === 'other_regime' && (
            <div className="rounded-xl border border-[#B45309]/25 bg-[#FEF6E6] p-3">
              <div className="mb-1.5 text-xs font-semibold text-[#92400E]">
                Chế độ khác có được công ty trả lương không?
              </div>
              <div className="flex flex-col gap-2 text-xs text-[#0F172A]">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="otherRegimePaid"
                    checked={reqForm.otherRegimePaid}
                    onChange={() => setReqForm((prev) => ({ ...prev, otherRegimePaid: true }))}
                    className="accent-[#1B365D]"
                  />
                  <span>
                    <strong>Có hưởng lương</strong> → Ghi ký hiệu <strong>CD</strong> (vd: hiếu, hỉ)
                  </span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="otherRegimePaid"
                    checked={!reqForm.otherRegimePaid}
                    onChange={() => setReqForm((prev) => ({ ...prev, otherRegimePaid: false }))}
                    className="accent-[#1B365D]"
                  />
                  <span>
                    <strong>Không hưởng lương / BHXH chi trả</strong> → Ghi ký hiệu <strong>KL</strong>
                  </span>
                </label>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                Từ ngày <span className="text-[#C2410C]">*</span>
              </label>
              <input
                type="date"
                required
                value={reqForm.startDate}
                onChange={(e) =>
                  setReqForm((prev) => ({
                    ...prev,
                    startDate: e.target.value,
                    endDate: e.target.value > prev.endDate ? e.target.value : prev.endDate,
                  }))
                }
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                Đến ngày <span className="text-[#C2410C]">*</span>
              </label>
              <input
                type="date"
                required
                value={reqForm.endDate}
                onChange={(e) => setReqForm((prev) => ({ ...prev, endDate: e.target.value }))}
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
              />
            </div>
          </div>

          <div className="rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] px-3 py-2 text-xs text-[#526075]">
            Dự tính:{' '}
            <strong className="tabular-nums text-[#1B365D]">
              {formatNumberVi(livePreviewWorkingDays.totalDays)} ngày
            </strong>{' '}
            ({livePreviewWorkingDays.count} ngày làm việc theo lịch{' '}
            {settings?.workSchedule === 'mon_fri' ? 'T2–T6' : 'T2–T7'})
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#0F172A]">Lý do nghỉ</label>
            <textarea
              rows={2}
              value={reqForm.reason}
              onChange={(e) => setReqForm((prev) => ({ ...prev, reason: e.target.value }))}
              placeholder="Nhập lý do nghỉ phép..."
              className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
            />
          </div>
        </form>
      </Modal>

      {/* Approve Leave Modal */}
      <Modal
        open={Boolean(approveTarget)}
        title="Xác nhận duyệt đơn nghỉ phép"
        subtitle={
          approveTarget
            ? `${approveTarget.employeeName ?? `#${approveTarget.employeeId}`} · ${formatDateVi(approveTarget.startDate)}${approveTarget.endDate !== approveTarget.startDate ? ` → ${formatDateVi(approveTarget.endDate)}` : ''}`
            : ''
        }
        onClose={() => {
          setApproveTarget(null);
          setApprovePreview(null);
        }}
        size="md"
        footer={
          <>
            <button
              type="button"
              disabled={approving}
              onClick={() => {
                setApproveTarget(null);
                setApprovePreview(null);
              }}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={
                approving ||
                loadingPreview ||
                !approvePreview ||
                (approvePreview.exceedsQuota && !overdraftConfirmed)
              }
              onClick={() => void handleConfirmApprove()}
              className="rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {approving ? 'Đang duyệt...' : 'Xác nhận duyệt & đồng bộ bảng công'}
            </button>
          </>
        }
      >
        {loadingPreview || !approvePreview || !approveTarget ? (
          <div className="flex h-28 items-center justify-center gap-2 text-xs text-[#526075]">
            <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
            Đang kiểm tra quỹ phép và xung đột bảng chấm công...
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-3.5">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[#526075]">Số ngày làm việc áp dụng:</span>
                  <div className="tabular-nums font-bold text-[#0F172A]">
                    {approvePreview.workingDates.length} ngày (
                    {formatNumberVi(approveTarget.totalDays)} công phép)
                  </div>
                </div>
                <div>
                  <span className="text-[#526075]">Ký hiệu ghi vào bảng công:</span>
                  <div className="font-bold text-[#1B365D]">
                    {approveTarget.leaveType === 'annual'
                      ? approveTarget.session === 'full'
                        ? 'P'
                        : 'P/2'
                      : approveTarget.leaveType === 'unpaid'
                        ? 'KL'
                        : approveTarget.otherRegimePaid
                          ? 'CD'
                          : 'KL'}
                  </div>
                </div>
              </div>
              {approveTarget.leaveType === 'annual' && approvePreview.projectedRemainingDays !== null && (
                <div className="mt-2 border-t border-[#DCE3EE] pt-2">
                  Số phép còn lại dự kiến sau khi duyệt:{' '}
                  <strong
                    className={`tabular-nums ${approvePreview.exceedsQuota ? 'text-[#C2410C]' : 'text-[#2B548E]'}`}
                  >
                    {formatNumberVi(approvePreview.projectedRemainingDays)} ngày
                  </strong>
                </div>
              )}
            </div>

            {approvePreview.exceedsQuota && (
              <div className="space-y-2.5 rounded-xl border border-[#E85D1A]/35 bg-[#FFF1E8] p-3.5">
                <div className="flex items-start gap-2 text-[#9A3412]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E85D1A]" />
                  <div>
                    <div className="font-semibold">Cảnh báo ứng phép vượt quỹ</div>
                    <p className="mt-0.5 text-[11px]">
                      Duyệt đơn này sẽ làm số phép năm còn lại của nhân viên bị âm (
                      <strong className="tabular-nums">
                        {formatNumberVi(approvePreview.projectedRemainingDays ?? 0)} ngày
                      </strong>
                      ).
                    </p>
                  </div>
                </div>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#E85D1A]/25 bg-white px-3 py-2 font-medium text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={overdraftConfirmed}
                    onChange={(e) => setOverdraftConfirmed(e.target.checked)}
                    className="h-4 w-4 accent-[#E85D1A]"
                  />
                  Tôi xác nhận cho phép ứng phép vượt quỹ năm
                </label>
              </div>
            )}

            {approvePreview.conflictDates.length > 0 && (
              <div className="space-y-2.5 rounded-xl border border-[#B45309]/30 bg-[#FEF6E6] p-3.5">
                <div className="font-semibold text-[#92400E]">
                  Phát hiện {approvePreview.conflictDates.length} ngày đã có ký hiệu công trên bảng chấm công:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {approvePreview.conflictDates.map((c) => (
                    <span
                      key={c.workDate}
                      className="tabular-nums rounded-md border border-[#B45309]/25 bg-white px-2 py-0.5 text-[11px] font-medium text-[#92400E]"
                    >
                      {formatDateVi(c.workDate)}: <strong>{c.existingCode}</strong>
                    </span>
                  ))}
                </div>
                <div className="space-y-1.5 pt-1 text-[#0F172A]">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name="conflictStrategy"
                      value="overwrite"
                      checked={conflictStrategy === 'overwrite'}
                      onChange={() => setConflictStrategy('overwrite')}
                      className="accent-[#1B365D]"
                    />
                    <span>
                      <strong>Ghi đè</strong> lên các ô công đã điền sẵn
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name="conflictStrategy"
                      value="fill_empty"
                      checked={conflictStrategy === 'fill_empty'}
                      onChange={() => setConflictStrategy('fill_empty')}
                      className="accent-[#1B365D]"
                    />
                    <span>
                      <strong>Chỉ điền ô trống</strong> (giữ nguyên các ngày đã có ký hiệu công)
                    </span>
                  </label>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Reject Dialog */}
      <ConfirmDialog
        open={Boolean(rejectTarget)}
        title="Từ chối đơn nghỉ phép"
        message={
          rejectTarget ? (
            <p>
              Bạn chắc chắn muốn từ chối đơn nghỉ phép của{' '}
              <strong>{rejectTarget.employeeName ?? `#${rejectTarget.employeeId}`}</strong>?
            </p>
          ) : null
        }
        confirmLabel="Từ chối đơn"
        tone="danger"
        loading={actionBusy}
        onConfirm={() => void handleConfirmReject()}
        onCancel={() => setRejectTarget(null)}
      />

      {/* Cancel Approved Dialog */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Hủy đơn nghỉ phép đã duyệt"
        message={
          cancelTarget ? (
            <p>
              Hủy đơn nghỉ phép của{' '}
              <strong>{cancelTarget.employeeName ?? `#${cancelTarget.employeeId}`}</strong> sẽ tự
              động gỡ các ký hiệu gắn với đơn này trên bảng chấm công (chỉ cho phép khi kỳ lương
              chưa khóa).
            </p>
          ) : null
        }
        confirmLabel="Xác nhận hủy đơn"
        tone="warning"
        loading={actionBusy}
        onConfirm={() => void handleConfirmCancel()}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
