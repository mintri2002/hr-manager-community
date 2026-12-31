import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Download,
  Eye,
  FileDown,
  Lock,
  LockOpen,
  RefreshCw,
  RotateCcw,
  Wallet,
} from 'lucide-react';
import type {
  AppSettings,
  OfficePayrollInput,
  OfficePayrollRow,
  PayrollPeriod,
  PayslipViewData,
  PeriodStatus,
} from '../../shared/types';
import {
  ConfirmDialog,
  Drawer,
  EmptyState,
  Modal,
  MoneyInput,
  StatusBadge,
  useToast,
} from '../components/ui';
import {
  formatDateTimeVi,
  formatMonthVi,
  formatNumberVi,
  formatVnd,
  getErrorMessage,
} from '../lib/format';

export interface OfficePayrollPageProps {
  month: string;
  onPeriodStatusChange?: (status: PeriodStatus) => void;
}

export function OfficePayrollPage({
  month,
  onPeriodStatusChange,
}: OfficePayrollPageProps): React.ReactElement {
  const toast = useToast();

  const [period, setPeriod] = useState<PayrollPeriod | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [rows, setRows] = useState<OfficePayrollRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [drafts, setDrafts] = useState<Map<number, OfficePayrollInput>>(new Map());
  const [savingEmpId, setSavingEmpId] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const pendingSavesRef = useRef<Set<Promise<void>>>(new Set());

  // Confirm dialogs
  const [lockConfirmOpen, setLockConfirmOpen] = useState(false);
  const [unlockConfirmOpen, setUnlockConfirmOpen] = useState(false);
  const [refreshRatesConfirmOpen, setRefreshRatesConfirmOpen] = useState(false);

  // Formula Drawer
  const [drawerEmpId, setDrawerEmpId] = useState<number | null>(null);

  // Payslip preview modal
  const [payslipPreview, setPayslipPreview] = useState<PayslipViewData | null>(null);
  const [loadingPayslip, setLoadingPayslip] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const isLocked = period?.officeStatus === 'locked';
  const hasFrozenSnapshots = useMemo(
    () => !isLocked && rows.some((r) => r.isFromSnapshot),
    [isLocked, rows],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [loadedPeriod, loadedSettings, loadedRows] = await Promise.all([
        window.hrApi.getPeriod(month),
        window.hrApi.getSettings(),
        window.hrApi.getOfficePayroll(month),
      ]);
      setPeriod(loadedPeriod);
      onPeriodStatusChange?.(loadedPeriod.officeStatus);
      setSettings(loadedSettings);
      setRows(loadedRows);
      setDrafts(new Map(loadedRows.map((r) => [r.employee.id, { ...r.input }])));
    } catch (err) {
      toast.error(`Không thể tải bảng lương văn phòng: ${getErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  }, [month, onPeriodStatusChange, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const totals = useMemo(() => {
    let gross = 0;
    let deductions = 0;
    let advances = 0;
    let net = 0;
    for (const r of rows) {
      gross += r.result.grossPay;
      deductions += r.result.totalDeductions;
      advances += r.result.totalAdvance;
      net += r.result.netPay;
    }
    return { count: rows.length, gross, deductions, advances, net };
  }, [rows]);

  const getDraft = (row: OfficePayrollRow): OfficePayrollInput => {
    return drafts.get(row.employee.id) ?? row.input;
  };

  const patchDraft = (employeeId: number, base: OfficePayrollInput, patch: Partial<OfficePayrollInput>) => {
    setDrafts((curr) => {
      const next = new Map(curr);
      const current = curr.get(employeeId) ?? base;
      next.set(employeeId, { ...current, ...patch });
      return next;
    });
  };

  const inputsEqual = (a: OfficePayrollInput, b: OfficePayrollInput): boolean => {
    return (
      (a.kpiPercent || 0) === (b.kpiPercent || 0) &&
      (a.kpiManualAmount ?? null) === (b.kpiManualAmount ?? null) &&
      (a.otherBonus || 0) === (b.otherBonus || 0) &&
      (a.personalIncomeTax || 0) === (b.personalIncomeTax || 0) &&
      (a.otherDeduction || 0) === (b.otherDeduction || 0) &&
      (a.note ?? '') === (b.note ?? '')
    );
  };

  const flushPendingSaves = useCallback(async () => {
    while (pendingSavesRef.current.size > 0) {
      await Promise.allSettled(Array.from(pendingSavesRef.current));
    }
  }, []);

  const mergeSavedInputFields = (
    current: OfficePayrollInput | undefined,
    submitted: OfficePayrollInput,
    saved: OfficePayrollInput,
  ): OfficePayrollInput => {
    if (!current) return { ...saved };
    return {
      ...saved,
      kpiPercent: (current.kpiPercent || 0) === (submitted.kpiPercent || 0)
        ? saved.kpiPercent
        : current.kpiPercent,
      kpiManualAmount: (current.kpiManualAmount ?? null) === (submitted.kpiManualAmount ?? null)
        ? saved.kpiManualAmount
        : current.kpiManualAmount,
      otherBonus: (current.otherBonus || 0) === (submitted.otherBonus || 0)
        ? saved.otherBonus
        : current.otherBonus,
      personalIncomeTax: (current.personalIncomeTax || 0) === (submitted.personalIncomeTax || 0)
        ? saved.personalIncomeTax
        : current.personalIncomeTax,
      otherDeduction: (current.otherDeduction || 0) === (submitted.otherDeduction || 0)
        ? saved.otherDeduction
        : current.otherDeduction,
      note: (current.note ?? '') === (submitted.note ?? '')
        ? saved.note
        : current.note,
    };
  };

  const commitRowInput = (row: OfficePayrollRow, override?: Partial<OfficePayrollInput>): Promise<void> => {
    if (isLocked) return Promise.resolve();
    const baseDraft = getDraft(row);
    const submittedInput: OfficePayrollInput = {
      ...baseDraft,
      ...override,
      employeeId: row.employee.id,
      month,
    };
    if (inputsEqual(submittedInput, row.input)) return Promise.resolve();

    const savePromise = (async () => {
      setSavingEmpId(row.employee.id);
      try {
        await window.hrApi.saveOfficePayrollInput(submittedInput);
        const updatedRows = await window.hrApi.getOfficePayroll(month);
        setRows(updatedRows);
        const savedRow = updatedRows.find((r) => r.employee.id === row.employee.id);
        if (savedRow) {
          setDrafts((curr) => {
            const next = new Map(curr);
            next.set(
              row.employee.id,
              mergeSavedInputFields(curr.get(row.employee.id), submittedInput, savedRow.input),
            );
            return next;
          });
        }
      } catch (err) {
        toast.error(`Không thể lưu điều chỉnh lương: ${getErrorMessage(err)}`);
        setDrafts((curr) => {
          const next = new Map(curr);
          next.set(
            row.employee.id,
            mergeSavedInputFields(curr.get(row.employee.id), submittedInput, row.input),
          );
          return next;
        });
      } finally {
        setSavingEmpId((curr) => (curr === row.employee.id ? null : curr));
      }
    })();

    pendingSavesRef.current.add(savePromise);
    void savePromise.finally(() => {
      pendingSavesRef.current.delete(savePromise);
    });
    return savePromise;
  };

  const handleLockPeriod = async () => {
    setBusyAction('lock');
    try {
      await flushPendingSaves();
      const updated = await window.hrApi.lockOfficePeriod(month);
      setPeriod(updated);
      onPeriodStatusChange?.(updated.officeStatus);
      setLockConfirmOpen(false);
      toast.success(`Đã chốt kỳ lương văn phòng Tháng ${formatMonthVi(month)}.`);
      await loadData();
    } catch (err) {
      toast.error(`Không thể chốt kỳ lương: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnlockPeriod = async () => {
    setBusyAction('unlock');
    try {
      const updated = await window.hrApi.unlockOfficePeriod(month);
      setPeriod(updated);
      onPeriodStatusChange?.(updated.officeStatus);
      setUnlockConfirmOpen(false);
      toast.success(
        `Đã mở khóa kỳ lương Tháng ${formatMonthVi(month)}. Đơn giá chốt từ bản chụp cũ vẫn được giữ nguyên.`,
      );
      await loadData();
    } catch (err) {
      toast.error(`Không thể mở khóa kỳ lương: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshRates = async () => {
    setBusyAction('refresh-rates');
    try {
      await flushPendingSaves();
      await window.hrApi.refreshOfficePeriodRates(month);
      setRefreshRatesConfirmOpen(false);
      toast.success('Đã cập nhật lại đơn giá từ hồ sơ nhân sự hiện tại.');
      await loadData();
    } catch (err) {
      toast.error(`Không thể cập nhật lại đơn giá: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportExcel = async () => {
    setBusyAction('export');
    try {
      await flushPendingSaves();
      const res = await window.hrApi.exportReportExcel({ type: 'office_payroll', month });
      if (res.cancelled) return;
      if (res.ok) toast.success('Đã xuất Excel bảng lương văn phòng.');
      else toast.error(res.message ?? 'Xuất Excel thất bại.');
    } catch (err) {
      toast.error(`Lỗi xuất Excel: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const drawerRow = useMemo(
    () => (drawerEmpId !== null ? rows.find((r) => r.employee.id === drawerEmpId) ?? null : null),
    [drawerEmpId, rows],
  );

  const handlePreviewPayslip = async (employeeId: number) => {
    setLoadingPayslip(true);
    try {
      const views = await window.hrApi.buildPayslipViews({
        scope: 'office',
        month,
        ids: [employeeId],
      });
      if (views.length > 0) {
        setPayslipPreview(views[0]);
      } else {
        toast.warning('Không có dữ liệu phiếu lương cho nhân viên này.');
      }
    } catch (err) {
      toast.error(`Không thể tạo xem trước phiếu lương: ${getErrorMessage(err)}`);
    } finally {
      setLoadingPayslip(false);
    }
  };

  const handleExportPayslipPdf = async (employeeId: number) => {
    setExportingPdf(true);
    try {
      const res = await window.hrApi.exportPayslipsPdf({
        scope: 'office',
        month,
        ids: [employeeId],
        mode: 'separate',
      });
      if (res.cancelled) return;
      if (res.ok) toast.success('Đã xuất PDF phiếu lương.');
      else toast.error(res.message ?? 'Xuất PDF phiếu lương thất bại.');
    } catch (err) {
      toast.error(`Lỗi xuất PDF phiếu lương: ${getErrorMessage(err)}`);
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1920px] space-y-4">
      {/* Frozen Snapshot Banner (unlocked after snapshot exists) */}
      {hasFrozenSnapshots && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#B45309]/35 bg-[#FEF6E6] px-4 py-3 text-xs text-[#92400E]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
            <div>
              <strong>Đang giữ đơn giá từ bản chụp chốt kỳ cũ.</strong> Việc chỉnh sửa công hoặc KPI
              sẽ không làm thay đổi mức lương/tỷ lệ BH cũ. Chỉ nhấn nút bên phải khi bạn thực sự muốn
              áp dụng đơn giá mới từ hồ sơ nhân sự hiện tại.
            </div>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => setRefreshRatesConfirmOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#B45309] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#92400E] disabled:opacity-60"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Cập nhật lại đơn giá từ hồ sơ hiện tại
          </button>
        </div>
      )}

      {/* Locked Banner */}
      {isLocked && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2B548E]/25 bg-[#EBF2FA] px-4 py-2.5 text-xs text-[#0F172A]">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-[#1B365D]" />
            <span>
              Kỳ lương văn phòng <strong>Tháng {formatMonthVi(month)}</strong> đã được chốt
              {period?.lockedAt ? ` lúc ${formatDateTimeVi(period.lockedAt)}` : ''}. Toàn bộ số liệu
              đang đọc từ bản chụp lịch sử bất biến.
            </span>
          </div>
        </div>
      )}

      {/* Top KPI strip + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE3EE] bg-white p-4 shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        <div className="flex flex-wrap items-center gap-5">
          <div>
            <div className="text-[11px] font-medium text-[#526075]">Nhân sự</div>
            <div className="tabular-nums text-base font-bold text-[#0F172A]">
              {totals.count} người
            </div>
          </div>
          <div className="h-8 w-px bg-[#DCE3EE]" />
          <div>
            <div className="text-[11px] font-medium text-[#526075]">Tổng thu nhập (Gross)</div>
            <div className="tabular-nums text-base font-bold text-[#0F172A]">
              {formatVnd(totals.gross)}
            </div>
          </div>
          <div className="h-8 w-px bg-[#DCE3EE]" />
          <div>
            <div className="text-[11px] font-medium text-[#526075]">Tổng khấu trừ (gồm tạm ứng)</div>
            <div className="tabular-nums text-base font-bold text-[#C2410C]">
              {formatVnd(totals.deductions)}
            </div>
            {totals.advances > 0 && (
              <div className="tabular-nums text-[10px] text-[#526075]">
                Tạm ứng: {formatVnd(totals.advances)}
              </div>
            )}
          </div>
          <div className="h-8 w-px bg-[#DCE3EE]" />
          <div>
            <div className="text-[11px] font-medium text-[#526075]">Tổng Thực lĩnh</div>
            <div className="tabular-nums text-lg font-bold text-[#1B365D]">
              {formatVnd(totals.net)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F5F7FA]"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#1B365D] ${loading ? 'animate-spin' : ''}`} />
            Làm mới
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B365D]/30 bg-[#EBF2FA] px-3 py-2 text-xs font-semibold text-[#1B365D] hover:bg-[#D5ECDE] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Xuất Excel
          </button>

          {isLocked ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => setUnlockConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#B45309]/35 bg-[#FEF6E6] px-3.5 py-2 text-xs font-semibold text-[#B45309] hover:bg-[#FDEBC8] disabled:opacity-50"
            >
              <LockOpen className="h-3.5 w-3.5" />
              Mở khóa
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction !== null || rows.length === 0}
              onClick={() => setLockConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#2B548E] disabled:opacity-50"
            >
              <Lock className="h-3.5 w-3.5" />
              Chốt kỳ lương
            </button>
          )}
        </div>
      </div>

      {/* Main Payroll Table */}
      <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        {loading && rows.length === 0 ? (
          <div className="flex h-56 items-center justify-center gap-2 text-sm text-[#526075]">
            <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
            Đang tính bảng lương văn phòng Tháng {formatMonthVi(month)}...
          </div>
        ) : rows.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={<Wallet className="h-5 w-5" />}
              title="Chưa có dữ liệu bảng lương trong kỳ này"
              description="Hãy thêm nhân sự văn phòng và chấm công để hệ thống tự động tính lương."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-max min-w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#DCE3EE] bg-[#F5F7FA] text-[11px] font-semibold text-[#526075]">
                  <th className="sticky left-0 z-20 w-[78px] min-w-[78px] border-r border-[#DCE3EE] bg-[#F5F7FA] px-2.5 py-3 text-left">
                    Mã NV
                  </th>
                  <th className="sticky left-[78px] z-20 w-[170px] min-w-[170px] border-r-2 border-[#C5D0E0] bg-[#F5F7FA] px-3 py-3 text-left shadow-[2px_0_4px_rgba(8,48,24,0.04)]">
                    Họ tên
                  </th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-center">Công/Chuẩn</th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-right">Lương công</th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-right">Phụ cấp</th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-right">OT</th>
                  <th className="min-w-[135px] px-2.5 py-3 text-right">KPI</th>
                  <th className="min-w-[125px] px-2.5 py-3 text-right">Thưởng khác</th>
                  <th className="whitespace-nowrap bg-[#EBF2FA]/70 px-2.5 py-3 text-right text-[#1B365D]">
                    Gross
                  </th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-right">BH (NV)</th>
                  <th className="min-w-[125px] px-2.5 py-3 text-right">Thuế TNCN</th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-right">KT CĐ/M</th>
                  <th className="min-w-[125px] px-2.5 py-3 text-right">KT khác</th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-right">Tạm ứng</th>
                  <th className="min-w-[150px] px-2.5 py-3 text-left">Ghi chú</th>
                  <th className="sticky right-[56px] z-20 w-[124px] min-w-[124px] border-l-2 border-[#C5D0E0] bg-[#EBF2FA] px-3 py-3 text-right font-bold text-[#1B365D] shadow-[-2px_0_4px_rgba(8,48,24,0.04)]">
                    Thực lĩnh
                  </th>
                  <th className="sticky right-0 z-20 w-[56px] min-w-[56px] bg-[#F5F7FA] px-2 py-3 text-center">
                    Chi tiết
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF3EF]">
                {rows.map((row) => {
                  const emp = row.employee;
                  const res = row.result;
                  const draft = getDraft(row);
                  const isSavingThis = savingEmpId === emp.id;
                  const fixedAndLate = res.fixedDeduction + res.lateFine;

                  return (
                    <tr
                      key={emp.id}
                      className={`group hover:bg-[#F5F7FA]/70 ${isSavingThis ? 'opacity-80' : ''}`}
                    >
                      <td className="tabular-nums sticky left-0 z-10 w-[78px] min-w-[78px] border-r border-[#DCE3EE] bg-white px-2.5 py-2 font-semibold text-[#1B365D] group-hover:bg-[#F5F7FA]">
                        {emp.employeeCode}
                      </td>
                      <td className="sticky left-[78px] z-10 w-[170px] min-w-[170px] border-r-2 border-[#C5D0E0] bg-white px-3 py-2 shadow-[2px_0_4px_rgba(8,48,24,0.03)] group-hover:bg-[#F5F7FA]">
                        <button
                          type="button"
                          onClick={() => setDrawerEmpId(emp.id)}
                          className="w-full truncate text-left font-semibold text-[#0F172A] hover:text-[#1B365D] hover:underline"
                          title="Xem diễn giải công thức tính lương"
                        >
                          {emp.fullName}
                        </button>
                        <div className="flex items-center gap-1.5 text-[10px] text-[#526075]">
                          <span className="truncate">{emp.department || emp.position || '—'}</span>
                          {row.isFromSnapshot && !isLocked && (
                            <span
                              title="Đang giữ đơn giá từ bản chụp cũ"
                              className="shrink-0 rounded bg-[#FEF6E6] px-1 text-[9px] font-semibold text-[#B45309]"
                            >
                              Cũ
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-2.5 py-2 text-center text-[#0F172A]">
                        <span className="font-semibold">{formatNumberVi(res.paidDays)}</span>
                        <span className="text-[#526075]">/{formatNumberVi(res.standardDays)}</span>
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-2.5 py-2 text-right font-medium text-[#0F172A]">
                        {formatVnd(res.basePay, false)}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-2.5 py-2 text-right text-[#0F172A]">
                        {formatVnd(res.totalAllowances, false)}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-2.5 py-2 text-right text-[#0F172A]">
                        {res.otPay > 0 ? formatVnd(res.otPay, false) : '—'}
                      </td>

                      {/* KPI Inline Edit */}
                      <td className="px-2 py-1.5">
                        {emp.kpiMode === 'percent' ? (
                          <div className="space-y-0.5">
                            <div className="relative flex items-center">
                              <input
                                type="number"
                                step="1"
                                min="0"
                                disabled={isLocked}
                                value={draft.kpiPercent}
                                onChange={(e) =>
                                  patchDraft(emp.id, row.input, {
                                    kpiPercent: Number.parseFloat(e.target.value) || 0,
                                    kpiManualAmount: null,
                                  })
                                }
                                onBlur={() => void commitRowInput(row)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') e.currentTarget.blur();
                                }}
                                className="tabular-nums w-full rounded-md border border-[#DCE3EE] bg-white py-1 pr-6 pl-2 text-right text-xs outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                              />
                              <span className="pointer-events-none absolute right-2 text-[10px] text-[#526075]">
                                %
                              </span>
                            </div>
                            <div className="tabular-nums text-right text-[10px] text-[#526075]">
                              {formatVnd(res.kpiBonus, false)}
                            </div>
                          </div>
                        ) : (
                          <div onBlur={() => void commitRowInput(row)}>
                            <MoneyInput
                              value={draft.kpiManualAmount ?? 0}
                              disabled={isLocked}
                              showSuffix={false}
                              onChange={(val) =>
                                patchDraft(emp.id, row.input, { kpiManualAmount: val })
                              }
                              className="py-1 text-xs"
                            />
                          </div>
                        )}
                      </td>

                      {/* Other Bonus */}
                      <td className="px-2 py-1.5" onBlur={() => void commitRowInput(row)}>
                        <MoneyInput
                          value={draft.otherBonus}
                          disabled={isLocked}
                          showSuffix={false}
                          onChange={(val) => patchDraft(emp.id, row.input, { otherBonus: val })}
                          className="py-1 text-xs"
                        />
                      </td>

                      <td className="tabular-nums whitespace-nowrap bg-[#EBF2FA]/40 px-2.5 py-2 text-right font-semibold text-[#1B365D]">
                        {formatVnd(res.grossPay, false)}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-2.5 py-2 text-right text-[#0F172A]">
                        {res.totalInsurance > 0 ? formatVnd(res.totalInsurance, false) : '—'}
                      </td>

                      {/* PIT */}
                      <td className="px-2 py-1.5" onBlur={() => void commitRowInput(row)}>
                        <MoneyInput
                          value={draft.personalIncomeTax}
                          disabled={isLocked}
                          showSuffix={false}
                          onChange={(val) =>
                            patchDraft(emp.id, row.input, { personalIncomeTax: val })
                          }
                          className="py-1 text-xs"
                        />
                      </td>

                      <td className="tabular-nums whitespace-nowrap px-2.5 py-2 text-right text-[#0F172A]">
                        {fixedAndLate > 0 ? formatVnd(fixedAndLate, false) : '—'}
                      </td>

                      {/* Other Deduction */}
                      <td className="px-2 py-1.5" onBlur={() => void commitRowInput(row)}>
                        <MoneyInput
                          value={draft.otherDeduction}
                          disabled={isLocked}
                          showSuffix={false}
                          onChange={(val) => patchDraft(emp.id, row.input, { otherDeduction: val })}
                          className="py-1 text-xs"
                        />
                      </td>

                      {/* Auto-pulled Advance */}
                      <td className="tabular-nums whitespace-nowrap px-2.5 py-2 text-right">
                        {res.totalAdvance > 0 ? (
                          <span className="rounded-md bg-[#FFF1E8] px-2 py-0.5 text-[11px] font-semibold text-[#C2410C]">
                            {formatVnd(res.totalAdvance, false)}
                          </span>
                        ) : (
                          <span className="text-[#94A3B8]">—</span>
                        )}
                      </td>

                      {/* Note */}
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          disabled={isLocked}
                          value={draft.note}
                          onChange={(e) => patchDraft(emp.id, row.input, { note: e.target.value })}
                          onBlur={() => void commitRowInput(row)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') e.currentTarget.blur();
                          }}
                          placeholder="Ghi chú..."
                          className="w-full rounded-md border border-[#DCE3EE] bg-white px-2 py-1 text-xs outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                        />
                      </td>

                      <td className="tabular-nums sticky right-[56px] z-10 w-[124px] min-w-[124px] border-l-2 border-[#C5D0E0] bg-[#F4FAF6] px-3 py-2 text-right font-bold text-[#1B365D] shadow-[-2px_0_4px_rgba(8,48,24,0.03)]">
                        {formatVnd(res.netPay)}
                      </td>
                      <td className="sticky right-0 z-10 w-[56px] min-w-[56px] bg-white px-2 py-1.5 text-center group-hover:bg-[#F5F7FA]">
                        <button
                          type="button"
                          onClick={() => setDrawerEmpId(emp.id)}
                          title="Xem diễn giải công thức"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#1B365D] transition-colors hover:bg-[#EBF2FA]"
                        >
                          <Calculator className="h-4 w-4" />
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

      {/* Formula Explanation Drawer */}
      <Drawer
        open={Boolean(drawerRow)}
        title={
          drawerRow
            ? `Diễn giải lương — ${drawerRow.employee.fullName}`
            : 'Diễn giải công thức'
        }
        subtitle={
          drawerRow
            ? `${drawerRow.employee.employeeCode} · ${drawerRow.employee.department || 'Văn phòng'} · Kỳ Tháng ${formatMonthVi(month)}`
            : ''
        }
        onClose={() => setDrawerEmpId(null)}
        widthClass="max-w-xl"
        footer={
          drawerRow ? (
            <>
              <button
                type="button"
                disabled={loadingPayslip}
                onClick={() => void handlePreviewPayslip(drawerRow.employee.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F5F7FA] disabled:opacity-60"
              >
                <Eye className="h-3.5 w-3.5 text-[#1B365D]" />
                {loadingPayslip ? 'Đang tải...' : 'Xem trước phiếu lương'}
              </button>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => void handleExportPayslipPdf(drawerRow.employee.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
              >
                <FileDown className="h-3.5 w-3.5" />
                {exportingPdf ? 'Đang xuất...' : 'Xuất PDF phiếu lương'}
              </button>
            </>
          ) : undefined
        }
      >
        {drawerRow && (() => {
          const r = drawerRow.result;
          const incomeLines = r.explanations.filter((l) => l.category === 'income');
          const deductionLines = r.explanations.filter((l) => l.category === 'deduction');
          const rawNet = r.grossPay - r.totalDeductions;
          const hasRoundingDiff =
            settings?.roundingStep === 1000 && r.netPay !== rawNet;

          return (
            <div className="space-y-5 text-xs">
              {drawerRow.isFromSnapshot && (
                <div className="flex items-center gap-2 rounded-lg border border-[#2B548E]/25 bg-[#EBF2FA] px-3 py-2 text-[11px] text-[#1B365D]">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {isLocked
                      ? 'Đang hiển thị số liệu bất biến từ bản chụp chốt kỳ.'
                      : 'Đang giữ đơn giá từ bản chụp chốt kỳ cũ (có thể cập nhật lại sau khi bấm nút cập nhật trên bảng).'}
                  </span>
                </div>
              )}

              {/* Attendance Summary Strip */}
              <div className="grid grid-cols-3 gap-2 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-3 sm:grid-cols-6">
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">C_paid/std</div>
                  <div className="tabular-nums font-bold text-[#1B365D]">
                    {formatNumberVi(r.paidDays)}/{formatNumberVi(r.standardDays)}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">X/N</div>
                  <div className="tabular-nums font-semibold text-[#0F172A]">
                    {formatNumberVi(r.workDays)}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">Phép (P)</div>
                  <div className="tabular-nums font-semibold text-[#1D4ED8]">
                    {formatNumberVi(r.leaveDays)}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">Lễ/CD</div>
                  <div className="tabular-nums font-semibold text-[#B45309]">
                    {formatNumberVi(r.holidayDays)}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">KL / M</div>
                  <div className="tabular-nums font-semibold text-[#C2410C]">
                    {formatNumberVi(r.unpaidDays)} / {r.lateCount}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[10px] text-[#526075]">OT (h)</div>
                  <div className="tabular-nums font-semibold text-[#E85D1A]">
                    {formatNumberVi(r.otNormal + r.otWeekend + r.otHoliday)}
                  </div>
                </div>
              </div>

              {/* Income Breakdown */}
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

              {/* Deduction Breakdown */}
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

              {/* Net Pay Box */}
              <div className="rounded-xl border-2 border-[#1B365D]/25 bg-[#F4FAF6] p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-bold text-[#0F172A]">Thực lĩnh cuối cùng</span>
                  <span className="tabular-nums text-xl font-bold text-[#1B365D]">
                    {formatVnd(r.netPay)}
                  </span>
                </div>
                {hasRoundingDiff && (
                  <p className="mt-2 rounded-lg border border-[#B45309]/25 bg-[#FEF6E6] px-2.5 py-1.5 text-[11px] text-[#92400E]">
                    Lưu ý làm tròn đến 1.000 ₫: Tổng trước làm tròn là{' '}
                    <strong className="tabular-nums">{formatVnd(rawNet)}</strong>, chênh lệch làm tròn{' '}
                    <strong className="tabular-nums">
                      {r.netPay - rawNet > 0 ? '+' : ''}
                      {formatVnd(r.netPay - rawNet)}
                    </strong>
                    .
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
                  onClick={() => void handleExportPayslipPdf(drawerRow.employee.id)}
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
              <div>
                <span className="text-[#526075]">Họ tên:</span>{' '}
                <strong>{payslipPreview.fullName}</strong>
              </div>
              <div>
                <span className="text-[#526075]">Phòng ban:</span>{' '}
                <strong>{payslipPreview.departmentOrProject}</strong>
              </div>
              {payslipPreview.position && (
                <div>
                  <span className="text-[#526075]">Chức vụ:</span>{' '}
                  <strong>{payslipPreview.position}</strong>
                </div>
              )}
              {payslipPreview.bankAccount && (
                <div className="col-span-2">
                  <span className="text-[#526075]">Ngân hàng:</span>{' '}
                  <strong className="tabular-nums">
                    {payslipPreview.bankAccount} {payslipPreview.bankName ? `(${payslipPreview.bankName})` : ''}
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

      {/* Lock Confirm */}
      <ConfirmDialog
        open={lockConfirmOpen}
        title={`Chốt kỳ lương văn phòng Tháng ${formatMonthVi(month)}`}
        message={
          <div className="space-y-2">
            <p>
              Khi chốt kỳ lương, hệ thống sẽ chụp ảnh toàn bộ đơn giá, công, phụ cấp, KPI và kết quả
              của <strong>{rows.length} nhân viên</strong> (Tổng thực lĩnh:{' '}
              <strong className="tabular-nums text-[#1B365D]">{formatVnd(totals.net)}</strong>).
            </p>
            <p className="text-xs text-[#526075]">
              Bảng chấm công và bảng lương tháng này sẽ chuyển sang chế độ chỉ đọc để đảm bảo dữ liệu
              lịch sử bất biến.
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
        title={`Mở khóa kỳ lương Tháng ${formatMonthVi(month)}`}
        message={
          <div className="space-y-2">
            <p>
              Mở khóa để điều chỉnh sai sót (ví dụ chấm công hoặc KPI).
            </p>
            <p className="rounded-lg border border-[#B45309]/25 bg-[#FEF6E6] px-3 py-2 text-xs text-[#92400E]">
              <strong>An toàn lịch sử:</strong> Đơn giá lương, phụ cấp và tỷ lệ bảo hiểm vẫn giữ
              nguyên từ bản chụp chốt kỳ cũ — không tự động áp lại đơn giá mới từ hồ sơ nhân sự.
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
              Thao tác này sẽ xóa bản chụp đơn giá cũ của{' '}
              <strong>Tháng {formatMonthVi(month)}</strong> và tính lại toàn bộ bảng lương theo mức
              lương, phụ cấp, tỷ lệ bảo hiểm và tham số Cài đặt hiện hành.
            </p>
            <p className="text-xs text-[#C2410C]">
              Chỉ thực hiện nếu bạn chắc chắn muốn tính lại theo hồ sơ mới.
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
