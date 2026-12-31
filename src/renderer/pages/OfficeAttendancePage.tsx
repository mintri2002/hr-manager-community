import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarCheck2,
  CalendarPlus,
  Clock,
  Download,
  FileDown,
  Lock,
  RefreshCw,
  Save,
  Upload,
} from 'lucide-react';
import { isWorkingDay, listMonthDates } from '../../shared/date-utils';
import { summarizeOfficeAttendance } from '../../shared/payroll-engine';
import type {
  AppSettings,
  OfficeAttendanceCode,
  OfficeAttendanceRow,
  OfficeEmployee,
  PayrollPeriod,
  PeriodStatus,
} from '../../shared/types';
import { EmptyState, Modal, useToast } from '../components/ui';
import {
  formatDateVi,
  formatMonthVi,
  formatNumberVi,
  getErrorMessage,
} from '../lib/format';

export interface OfficeAttendancePageProps {
  month: string;
  onPeriodStatusChange?: (status: PeriodStatus) => void;
}

type CodeOption = Exclude<OfficeAttendanceCode, null>;

const ATTENDANCE_CODES: CodeOption[] = ['X', 'N', 'P', 'P/2', 'L', 'CD', 'KL', 'M'];

const CODE_META: Record<
  CodeOption,
  { label: string; shortDesc: string; cellClass: string; pillClass: string }
> = {
  X: {
    label: 'Đủ công',
    shortDesc: '1,0 công',
    cellClass: 'bg-white text-[#1B365D] font-semibold',
    pillClass: 'border-[#2B548E]/25 bg-[#EBF2FA] text-[#1B365D]',
  },
  N: {
    label: 'Nửa công',
    shortDesc: '0,5 công',
    cellClass: 'bg-[#F0FDF4] text-[#15803D] font-semibold',
    pillClass: 'border-[#15803D]/25 bg-[#DCFCE7] text-[#15803D]',
  },
  P: {
    label: 'Phép năm',
    shortDesc: '1,0 phép',
    cellClass: 'bg-[#EFF6FF] text-[#1D4ED8] font-semibold',
    pillClass: 'border-[#1D4ED8]/25 bg-[#EFF6FF] text-[#1D4ED8]',
  },
  'P/2': {
    label: 'Nửa phép',
    shortDesc: '0,5 công + 0,5 phép',
    cellClass: 'bg-[#EFF6FF] text-[#1E40AF] font-semibold',
    pillClass: 'border-[#1E40AF]/25 bg-[#DBEAFE] text-[#1E40AF]',
  },
  L: {
    label: 'Nghỉ lễ',
    shortDesc: '1,0 lễ có lương',
    cellClass: 'bg-[#FEF6E6] text-[#B45309] font-semibold',
    pillClass: 'border-[#B45309]/25 bg-[#FEF6E6] text-[#B45309]',
  },
  CD: {
    label: 'Chế độ',
    shortDesc: '1,0 hưởng lương',
    cellClass: 'bg-[#FEF6E6] text-[#92400E] font-semibold',
    pillClass: 'border-[#92400E]/25 bg-[#FEF3C7] text-[#92400E]',
  },
  KL: {
    label: 'Không lương',
    shortDesc: '0 công',
    cellClass: 'bg-[#FFF1E8] text-[#C2410C] font-semibold',
    pillClass: 'border-[#C2410C]/25 bg-[#FFF1E8] text-[#C2410C]',
  },
  M: {
    label: 'Đi muộn',
    shortDesc: '1,0 công (đếm M)',
    cellClass: 'bg-[#FEF3C7] text-[#92400E] font-semibold',
    pillClass: 'border-[#D97706]/30 bg-[#FEF3C7] text-[#92400E]',
  },
};

const WEEKDAY_SHORT_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

function weekdayLabel(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return WEEKDAY_SHORT_VI[dow] ?? '';
}

function cellKey(employeeId: number, workDate: string): string {
  return `${employeeId}|${workDate}`;
}

function makeEmptyRow(employeeId: number, workDate: string): OfficeAttendanceRow {
  return {
    employeeId,
    workDate,
    code: null,
    otNormal: 0,
    otWeekend: 0,
    otHoliday: 0,
    leaveRequestId: null,
    note: '',
  };
}

export function OfficeAttendancePage({
  month,
  onPeriodStatusChange,
}: OfficeAttendancePageProps): React.ReactElement {
  const toast = useToast();

  const [period, setPeriod] = useState<PayrollPeriod | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [employees, setEmployees] = useState<OfficeEmployee[]>([]);
  const [cellMap, setCellMap] = useState<Map<string, OfficeAttendanceRow>>(new Map());
  const [loading, setLoading] = useState(true);

  const [stdDaysInput, setStdDaysInput] = useState<string>('');
  const [savingStdDays, setSavingStdDays] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [activeCell, setActiveCell] = useState<{ employeeId: number; workDate: string } | null>(
    null,
  );
  const cellRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  // Holiday modal
  const [holidayModalOpen, setHolidayModalOpen] = useState(false);
  const [holidayDate, setHolidayDate] = useState('');

  // Cell detail / OT modal
  const [detailTarget, setDetailTarget] = useState<OfficeAttendanceRow | null>(null);
  const [detailSaving, setDetailSaving] = useState(false);

  // Employee OT quick editor
  const [otModalEmp, setOtModalEmp] = useState<OfficeEmployee | null>(null);
  const [otDraftDate, setOtDraftDate] = useState('');
  const [otDraftNormal, setOtDraftNormal] = useState(0);
  const [otDraftWeekend, setOtDraftWeekend] = useState(0);
  const [otDraftHoliday, setOtDraftHoliday] = useState(0);
  const [otDraftNote, setOtDraftNote] = useState('');
  const [otSaving, setOtSaving] = useState(false);

  const monthDates = useMemo(() => listMonthDates(month), [month]);
  const workSchedule = settings?.workSchedule ?? 'mon_sat';
  const isLocked = period?.officeStatus === 'locked';

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [loadedPeriod, loadedSettings, loadedEmps, loadedAtt] = await Promise.all([
        window.hrApi.getPeriod(month),
        window.hrApi.getSettings(),
        window.hrApi.listOfficeEmployees({ status: 'all' }),
        window.hrApi.getOfficeAttendance(month),
      ]);
      setPeriod(loadedPeriod);
      setStdDaysInput(String(loadedPeriod.officeStandardDays));
      onPeriodStatusChange?.(loadedPeriod.officeStatus);
      setSettings(loadedSettings);

      const attEmpIds = new Set(loadedAtt.map((r) => r.employeeId));
      const visibleEmps = loadedEmps.filter(
        (e) => e.status === 'active' || e.status === 'probation' || attEmpIds.has(e.id),
      );
      setEmployees(visibleEmps);

      const map = new Map<string, OfficeAttendanceRow>();
      for (const row of loadedAtt) {
        map.set(cellKey(row.employeeId, row.workDate), row);
      }
      setCellMap(map);
    } catch (err) {
      toast.error(`Không thể tải bảng chấm công: ${getErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  }, [month, onPeriodStatusChange, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (monthDates.length > 0 && !holidayDate.startsWith(`${month}-`)) {
      setHolidayDate(monthDates[0]);
    }
  }, [month, monthDates, holidayDate]);

  const rowsByEmployee = useMemo(() => {
    const map = new Map<number, OfficeAttendanceRow[]>();
    for (const emp of employees) {
      const rows: OfficeAttendanceRow[] = [];
      for (const d of monthDates) {
        const existing = cellMap.get(cellKey(emp.id, d));
        if (existing) rows.push(existing);
      }
      map.set(emp.id, rows);
    }
    return map;
  }, [employees, monthDates, cellMap]);

  const summaryByEmployee = useMemo(() => {
    const map = new Map<number, ReturnType<typeof summarizeOfficeAttendance>>();
    for (const emp of employees) {
      map.set(emp.id, summarizeOfficeAttendance(rowsByEmployee.get(emp.id) ?? []));
    }
    return map;
  }, [employees, rowsByEmployee]);

  const saveStandardDays = async () => {
    if (!period || isLocked) return;
    const parsed = Number.parseFloat(stdDaysInput.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 31) {
      toast.warning('Số ngày công chuẩn phải lớn hơn 0 và không vượt quá 31.');
      setStdDaysInput(String(period.officeStandardDays));
      return;
    }
    if (parsed === period.officeStandardDays) return;

    setSavingStdDays(true);
    try {
      const updated = await window.hrApi.updateOfficeStandardDays(month, parsed);
      setPeriod(updated);
      setStdDaysInput(String(updated.officeStandardDays));
      toast.success(`Đã cập nhật số ngày công chuẩn: ${formatNumberVi(updated.officeStandardDays)} ngày.`);
    } catch (err) {
      setStdDaysInput(String(period.officeStandardDays));
      toast.error(getErrorMessage(err));
    } finally {
      setSavingStdDays(false);
    }
  };

  const persistCell = useCallback(
    async (updated: OfficeAttendanceRow) => {
      if (isLocked) return;
      const key = cellKey(updated.employeeId, updated.workDate);
      const prev = cellMap.get(key);
      setCellMap((curr) => {
        const next = new Map(curr);
        next.set(key, updated);
        return next;
      });
      try {
        await window.hrApi.saveOfficeAttendanceCells([updated]);
      } catch (err) {
        setCellMap((curr) => {
          const next = new Map(curr);
          if (prev) next.set(key, prev);
          else next.delete(key);
          return next;
        });
        toast.error(`Không thể lưu ô chấm công: ${getErrorMessage(err)}`);
      }
    },
    [cellMap, isLocked, toast],
  );

  const setCellCode = useCallback(
    (employeeId: number, workDate: string, code: OfficeAttendanceCode) => {
      if (isLocked) return;
      const existing = cellMap.get(cellKey(employeeId, workDate)) ?? makeEmptyRow(employeeId, workDate);
      // Clear leaveRequestId when HR manually overrides the cell code
      const updated: OfficeAttendanceRow = {
        ...existing,
        code,
        leaveRequestId: code === existing.code ? existing.leaveRequestId : null,
      };
      void persistCell(updated);
    },
    [cellMap, isLocked, persistCell],
  );

  const focusCell = useCallback((empIdx: number, dateIdx: number) => {
    const emp = employees[empIdx];
    const workDate = monthDates[dateIdx];
    if (!emp || !workDate) return;
    const key = cellKey(emp.id, workDate);
    setActiveCell({ employeeId: emp.id, workDate });
    const el = cellRefs.current.get(key);
    el?.focus();
  }, [employees, monthDates]);

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    empIdx: number,
    dateIdx: number,
  ) => {
    const emp = employees[empIdx];
    const workDate = monthDates[dateIdx];
    if (!emp || !workDate) return;

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusCell(empIdx, Math.min(monthDates.length - 1, dateIdx + 1));
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusCell(empIdx, Math.max(0, dateIdx - 1));
      return;
    }
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault();
      focusCell(Math.min(employees.length - 1, empIdx + 1), dateIdx);
      return;
    }
    if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) {
      e.preventDefault();
      focusCell(Math.max(0, empIdx - 1), dateIdx);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (!e.shiftKey) {
        if (dateIdx < monthDates.length - 1) focusCell(empIdx, dateIdx + 1);
        else if (empIdx < employees.length - 1) focusCell(empIdx + 1, 0);
      } else {
        if (dateIdx > 0) focusCell(empIdx, dateIdx - 1);
        else if (empIdx > 0) focusCell(empIdx - 1, monthDates.length - 1);
      }
      return;
    }

    if (isLocked) return;

    const k = e.key.toLowerCase();
    if (k === 'x') {
      e.preventDefault();
      setCellCode(emp.id, workDate, 'X');
    } else if (k === 'n') {
      e.preventDefault();
      setCellCode(emp.id, workDate, 'N');
    } else if (k === 'p') {
      e.preventDefault();
      const cur = cellMap.get(cellKey(emp.id, workDate))?.code;
      setCellCode(emp.id, workDate, cur === 'P' ? 'P/2' : 'P');
    } else if (k === '2') {
      e.preventDefault();
      setCellCode(emp.id, workDate, 'P/2');
    } else if (k === 'l') {
      e.preventDefault();
      setCellCode(emp.id, workDate, 'L');
    } else if (k === 'c') {
      e.preventDefault();
      setCellCode(emp.id, workDate, 'CD');
    } else if (k === 'k') {
      e.preventDefault();
      setCellCode(emp.id, workDate, 'KL');
    } else if (k === 'm') {
      e.preventDefault();
      setCellCode(emp.id, workDate, 'M');
    } else if (k === 'o') {
      e.preventDefault();
      setDetailTarget(cellMap.get(cellKey(emp.id, workDate)) ?? makeEmptyRow(emp.id, workDate));
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      setCellCode(emp.id, workDate, null);
    }
  };

  const handleFillDefaultX = async () => {
    if (isLocked) return;
    setBusyAction('fill');
    try {
      const res = await window.hrApi.fillOfficeAttendanceSchedule(month, 'X');
      toast.success(`Đã điền đủ công X cho ${res.updated} ô còn trống theo lịch làm việc.`);
      await loadAll();
    } catch (err) {
      toast.error(`Không thể điền công mặc định: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyHoliday = async () => {
    if (isLocked || !holidayDate) return;
    setBusyAction('holiday');
    try {
      const res = await window.hrApi.applyOfficeHoliday(month, holidayDate);
      toast.success(`Đã áp dụng ngày lễ (${formatDateVi(holidayDate)}) cho ${res.updated} nhân viên.`);
      setHolidayModalOpen(false);
      await loadAll();
    } catch (err) {
      toast.error(`Không thể áp dụng ngày lễ: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadTemplate = async () => {
    setBusyAction('template');
    try {
      const res = await window.hrApi.downloadExcelTemplate('office_attendance');
      if (res.cancelled) return;
      if (res.ok) toast.success('Đã tải file mẫu Excel chấm công văn phòng.');
      else toast.error(res.message ?? 'Không thể tải file mẫu.');
    } catch (err) {
      toast.error(`Lỗi tải mẫu Excel: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportExcel = async () => {
    if (isLocked) return;
    setBusyAction('import');
    try {
      const res = await window.hrApi.importOfficeAttendanceExcel(month);
      if (res.cancelled) return;
      if (res.ok) {
        toast.success(`Đã nhập thành công ${res.imported ?? 0} dòng chấm công từ Excel.`);
        if (res.warnings && res.warnings.length > 0) {
          toast.warning(`Lưu ý: ${res.warnings.slice(0, 2).join(' · ')}`);
        }
        await loadAll();
      } else {
        toast.error('Nhập Excel thất bại.');
      }
    } catch (err) {
      toast.error(`Lỗi nhập Excel: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportExcel = async () => {
    setBusyAction('export');
    try {
      const res = await window.hrApi.exportReportExcel({ type: 'office_attendance', month });
      if (res.cancelled) return;
      if (res.ok) toast.success('Đã xuất Excel bảng chấm công văn phòng.');
      else toast.error(res.message ?? 'Xuất Excel thất bại.');
    } catch (err) {
      toast.error(`Lỗi xuất Excel: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const saveCellDetailModal = async () => {
    if (!detailTarget || isLocked) return;
    setDetailSaving(true);
    try {
      await persistCell({
        ...detailTarget,
        otNormal: Math.max(0, Number(detailTarget.otNormal) || 0),
        otWeekend: Math.max(0, Number(detailTarget.otWeekend) || 0),
        otHoliday: Math.max(0, Number(detailTarget.otHoliday) || 0),
        note: detailTarget.note.trim(),
      });
      setDetailTarget(null);
    } finally {
      setDetailSaving(false);
    }
  };

  const openEmployeeOtModal = (emp: OfficeEmployee) => {
    const firstDate = monthDates[0] ?? `${month}-01`;
    const row = cellMap.get(cellKey(emp.id, firstDate));
    setOtModalEmp(emp);
    setOtDraftDate(firstDate);
    setOtDraftNormal(row?.otNormal ?? 0);
    setOtDraftWeekend(row?.otWeekend ?? 0);
    setOtDraftHoliday(row?.otHoliday ?? 0);
    setOtDraftNote(row?.note ?? '');
  };

  const selectOtDraftDate = (empId: number, dateIso: string) => {
    const row = cellMap.get(cellKey(empId, dateIso));
    setOtDraftDate(dateIso);
    setOtDraftNormal(row?.otNormal ?? 0);
    setOtDraftWeekend(row?.otWeekend ?? 0);
    setOtDraftHoliday(row?.otHoliday ?? 0);
    setOtDraftNote(row?.note ?? '');
  };

  const handleSaveEmployeeOtDay = async () => {
    if (!otModalEmp || !otDraftDate || isLocked) return;
    setOtSaving(true);
    try {
      const existing =
        cellMap.get(cellKey(otModalEmp.id, otDraftDate)) ?? makeEmptyRow(otModalEmp.id, otDraftDate);
      await persistCell({
        ...existing,
        otNormal: Math.max(0, Number(otDraftNormal) || 0),
        otWeekend: Math.max(0, Number(otDraftWeekend) || 0),
        otHoliday: Math.max(0, Number(otDraftHoliday) || 0),
        note: otDraftNote.trim(),
      });
      toast.success(`Đã lưu giờ OT ngày ${formatDateVi(otDraftDate)} cho ${otModalEmp.fullName}.`);
    } finally {
      setOtSaving(false);
    }
  };

  const activeCellRow = activeCell
    ? (cellMap.get(cellKey(activeCell.employeeId, activeCell.workDate)) ??
      makeEmptyRow(activeCell.employeeId, activeCell.workDate))
    : null;
  const activeEmp = activeCell ? employees.find((e) => e.id === activeCell.employeeId) : null;

  return (
    <div className="mx-auto max-w-[1920px] space-y-4">
      {/* Locked Banner */}
      {isLocked && (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#B45309]/30 bg-[#FEF6E6] px-4 py-2.5 text-xs text-[#92400E]">
          <Lock className="h-4 w-4 shrink-0 text-[#B45309]" />
          <span>
            Kỳ lương văn phòng <strong>Tháng {formatMonthVi(month)}</strong> đã chốt. Bảng chấm công
            đang ở chế độ <strong>chỉ đọc</strong> (mở khóa tại màn hình KPI & Bảng lương nếu cần điều chỉnh).
          </span>
        </div>
      )}

      {/* Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE3EE] bg-white p-3.5 shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        {/* Standard Days C_std */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] px-3 py-1.5">
            <label htmlFor="office-c-std" className="text-xs font-semibold text-[#0F172A]">
              Công chuẩn (C<sub>std</sub>):
            </label>
            <input
              id="office-c-std"
              type="number"
              step="0.5"
              min="1"
              max="31"
              disabled={isLocked || savingStdDays}
              value={stdDaysInput}
              onChange={(e) => setStdDaysInput(e.target.value)}
              onBlur={() => void saveStandardDays()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              className="tabular-nums w-16 rounded-md border border-[#C5D0E0] bg-white px-2 py-1 text-center text-xs font-bold text-[#1B365D] outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
            />
            <span className="text-xs text-[#526075]">ngày</span>
            <button
              type="button"
              disabled={isLocked || savingStdDays}
              onClick={() => void saveStandardDays()}
              title="Lưu số ngày công chuẩn"
              className="rounded-md p-1 text-[#1B365D] transition-colors hover:bg-white disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
            </button>
          </div>
          <span className="text-[11px] text-[#526075]">
            Lịch: <strong>{workSchedule === 'mon_sat' ? 'Thứ 2 – Thứ 7' : 'Thứ 2 – Thứ 6'}</strong>
          </span>
        </div>

        {/* Batch Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isLocked || busyAction !== null}
            onClick={() => void handleFillDefaultX()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CalendarCheck2 className="h-3.5 w-3.5" />
            {busyAction === 'fill' ? 'Đang điền...' : 'Điền đủ công X'}
          </button>

          <button
            type="button"
            disabled={isLocked || busyAction !== null}
            onClick={() => setHolidayModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#B45309]/30 bg-[#FEF6E6] px-3 py-2 text-xs font-semibold text-[#B45309] transition-colors hover:bg-[#FDEBC8] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            Áp dụng ngày lễ
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleDownloadTemplate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-2 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F5F7FA] disabled:opacity-50"
          >
            <FileDown className="h-3.5 w-3.5 text-[#526075]" />
            Tải mẫu Excel
          </button>

          <button
            type="button"
            disabled={isLocked || busyAction !== null}
            onClick={() => void handleImportExcel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-2 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F5F7FA] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-[#1B365D]" />
            Nhập Excel
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B365D]/30 bg-[#EBF2FA] px-3 py-2 text-xs font-semibold text-[#1B365D] transition-colors hover:bg-[#D5ECDE] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Xuất Excel bảng công
          </button>
        </div>
      </div>

      {/* Legend + Quick Entry Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DCE3EE] bg-white px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {ATTENDANCE_CODES.map((code) => (
            <button
              key={code}
              type="button"
              disabled={isLocked || !activeCell}
              onClick={() => {
                if (activeCell) setCellCode(activeCell.employeeId, activeCell.workDate, code);
              }}
              title={`${CODE_META[code].label} (${CODE_META[code].shortDesc}) — Phím tắt: ${code === 'P/2' ? '2 hoặc P×2' : code[0]}`}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-opacity disabled:cursor-default disabled:opacity-80 ${CODE_META[code].pillClass} ${!isLocked && activeCell ? 'hover:ring-2 hover:ring-[#1B365D]/20' : ''}`}
            >
              <strong>{code}</strong>
              <span className="hidden opacity-80 sm:inline">{CODE_META[code].label}</span>
            </button>
          ))}
          {!isLocked && activeCell && (
            <button
              type="button"
              onClick={() => setCellCode(activeCell.employeeId, activeCell.workDate, null)}
              className="rounded-md border border-[#DCE3EE] bg-white px-2 py-0.5 text-[11px] text-[#526075] hover:bg-[#F1F5F9]"
            >
              Xóa ô
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px] text-[#526075]">
          {activeEmp && activeCell ? (
            <div className="flex items-center gap-2">
              <span>
                Đang chọn: <strong className="text-[#0F172A]">{activeEmp.fullName}</strong> —{' '}
                <strong className="tabular-nums text-[#1B365D]">{formatDateVi(activeCell.workDate)}</strong>
              </span>
              {!isLocked && (
                <button
                  type="button"
                  onClick={() => setDetailTarget(activeCellRow)}
                  className="inline-flex items-center gap-1 rounded border border-[#DCE3EE] bg-[#F5F7FA] px-2 py-0.5 text-[11px] font-medium text-[#1B365D] hover:bg-[#EBF2FA]"
                >
                  <Clock className="h-3 w-3" />
                  OT / Ghi chú
                </button>
              )}
            </div>
          ) : (
            <span>
              Dùng mũi tên / Tab / Enter để di chuyển · Gõ X, N, P, 2, L, C, K, M · Nháy đúp ô để nhập OT
            </span>
          )}
        </div>
      </div>

      {/* 31-day Grid */}
      <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        {loading ? (
          <div className="flex h-56 items-center justify-center gap-2 text-sm text-[#526075]">
            <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
            Đang tải lưới chấm công Tháng {formatMonthVi(month)}...
          </div>
        ) : employees.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={<CalendarCheck2 className="h-5 w-5" />}
              title="Chưa có nhân viên văn phòng nào để chấm công"
              description="Vui lòng thêm nhân viên tại màn hình Nhân sự hành chính trước khi chấm công."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-max min-w-full border-collapse text-[11px]">
              <thead>
                <tr className="bg-[#F5F7FA] text-[#526075]">
                  <th className="sticky left-0 z-20 w-[82px] min-w-[82px] border-r border-b border-[#DCE3EE] bg-[#F5F7FA] px-2 py-2 text-left text-[11px] font-semibold">
                    Mã NV
                  </th>
                  <th className="sticky left-[82px] z-20 w-[180px] min-w-[180px] border-r-2 border-b border-[#C5D0E0] bg-[#F5F7FA] px-2.5 py-2 text-left text-[11px] font-semibold shadow-[2px_0_4px_rgba(8,48,24,0.04)]">
                    Họ tên
                  </th>

                  {monthDates.map((d) => {
                    const working = isWorkingDay(d, workSchedule);
                    const dayNum = Number(d.slice(8, 10));
                    const dow = weekdayLabel(d);
                    return (
                      <th
                        key={d}
                        className={`w-[34px] min-w-[34px] border-r border-b border-[#DCE3EE] px-0.5 py-1.5 text-center font-semibold ${
                          working ? 'bg-[#F5F7FA] text-[#0F172A]' : 'bg-[#E9EFEA] text-[#64748B]'
                        }`}
                      >
                        <div className="tabular-nums leading-tight">{dayNum}</div>
                        <div className={`text-[9px] font-normal ${dow === 'CN' ? 'text-[#C2410C]' : ''}`}>
                          {dow}
                        </div>
                      </th>
                    );
                  })}

                  {/* Sticky Right Summaries */}
                  <th className="sticky right-[215px] z-20 w-[44px] min-w-[44px] border-b border-l-2 border-r border-[#C5D0E0] bg-[#EBF2FA] px-1 py-2 text-center font-semibold text-[#1B365D] shadow-[-2px_0_4px_rgba(8,48,24,0.04)]">
                    X/N
                  </th>
                  <th className="sticky right-[175px] z-20 w-[40px] min-w-[40px] border-r border-b border-[#DCE3EE] bg-[#EFF6FF] px-1 py-2 text-center font-semibold text-[#1D4ED8]">
                    P
                  </th>
                  <th className="sticky right-[131px] z-20 w-[44px] min-w-[44px] border-r border-b border-[#DCE3EE] bg-[#FEF6E6] px-1 py-2 text-center font-semibold text-[#B45309]">
                    L/CD
                  </th>
                  <th className="sticky right-[91px] z-20 w-[40px] min-w-[40px] border-r border-b border-[#DCE3EE] bg-[#FFF1E8] px-1 py-2 text-center font-semibold text-[#C2410C]">
                    KL
                  </th>
                  <th className="sticky right-[51px] z-20 w-[40px] min-w-[40px] border-r border-b border-[#DCE3EE] bg-[#FEF3C7] px-1 py-2 text-center font-semibold text-[#92400E]">
                    M
                  </th>
                  <th className="sticky right-0 z-20 w-[51px] min-w-[51px] border-b border-[#DCE3EE] bg-[#F5F7FA] px-1 py-2 text-center font-semibold text-[#0F172A]">
                    OT
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EE]">
                {employees.map((emp, empIdx) => {
                  const sum = summaryByEmployee.get(emp.id);
                  const totalOt = (sum?.otNormal ?? 0) + (sum?.otWeekend ?? 0) + (sum?.otHoliday ?? 0);
                  return (
                    <tr key={emp.id} className="group hover:bg-[#F5F7FA]/40">
                      <td className="tabular-nums sticky left-0 z-10 w-[82px] min-w-[82px] border-r border-[#DCE3EE] bg-white px-2 py-1.5 font-semibold text-[#1B365D] group-hover:bg-[#F5F7FA]">
                        {emp.employeeCode}
                      </td>
                      <td className="sticky left-[82px] z-10 w-[180px] min-w-[180px] truncate border-r-2 border-[#C5D0E0] bg-white px-2.5 py-1.5 font-medium text-[#0F172A] shadow-[2px_0_4px_rgba(8,48,24,0.03)] group-hover:bg-[#F5F7FA]" title={emp.fullName}>
                        {emp.fullName}
                      </td>

                      {monthDates.map((d, dateIdx) => {
                        const working = isWorkingDay(d, workSchedule);
                        const row = cellMap.get(cellKey(emp.id, d));
                        const code = row?.code ?? null;
                        const hasOt = Boolean(
                          row && (row.otNormal > 0 || row.otWeekend > 0 || row.otHoliday > 0),
                        );
                        const hasNote = Boolean(row && row.note);
                        const isSelected =
                          activeCell?.employeeId === emp.id && activeCell?.workDate === d;
                        const bgClass = code
                          ? CODE_META[code].cellClass
                          : working
                            ? 'bg-white text-[#94A3B8]'
                            : 'bg-[#EEF2F0] text-[#94A3B8]';

                        return (
                          <td
                            key={d}
                            className="border-r border-[#DCE3EE] p-0"
                          >
                            <button
                              ref={(el) => {
                                const k = cellKey(emp.id, d);
                                if (el) cellRefs.current.set(k, el);
                                else cellRefs.current.delete(k);
                              }}
                              type="button"
                              onClick={() => setActiveCell({ employeeId: emp.id, workDate: d })}
                              onFocus={() => setActiveCell({ employeeId: emp.id, workDate: d })}
                              onDoubleClick={() => {
                                if (!isLocked) {
                                  setDetailTarget(row ?? makeEmptyRow(emp.id, d));
                                }
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, empIdx, dateIdx)}
                              title={`${emp.fullName} — ${formatDateVi(d)}${code ? ` | ${code} (${CODE_META[code].label})` : ''}${hasOt ? ` | OT: ${row?.otNormal ?? 0}/${row?.otWeekend ?? 0}/${row?.otHoliday ?? 0}h` : ''}${hasNote ? ` | Ghi chú: ${row?.note}` : ''}`}
                              className={`relative flex h-8 w-[34px] items-center justify-center text-[10px] leading-none transition-colors outline-none ${bgClass} ${
                                isSelected
                                  ? 'z-10 ring-2 ring-inset ring-[#1B365D]'
                                  : isLocked
                                    ? 'cursor-default'
                                    : 'hover:bg-[#EBF2FA]/70'
                              }`}
                            >
                              {code ?? ''}
                              {(hasOt || hasNote) && (
                                <span
                                  className={`absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full ${hasOt ? 'bg-[#E85D1A]' : 'bg-[#1B365D]'}`}
                                />
                              )}
                            </button>
                          </td>
                        );
                      })}

                      {/* Sticky Right Summaries */}
                      <td className="tabular-nums sticky right-[215px] z-10 w-[44px] min-w-[44px] border-l-2 border-r border-[#C5D0E0] bg-[#F4FAF6] px-1 py-1.5 text-center font-bold text-[#1B365D] shadow-[-2px_0_4px_rgba(8,48,24,0.03)]">
                        {formatNumberVi(sum?.workDays ?? 0)}
                      </td>
                      <td className="tabular-nums sticky right-[175px] z-10 w-[40px] min-w-[40px] border-r border-[#DCE3EE] bg-[#F5F9FF] px-1 py-1.5 text-center font-semibold text-[#1D4ED8]">
                        {formatNumberVi(sum?.leaveDays ?? 0)}
                      </td>
                      <td className="tabular-nums sticky right-[131px] z-10 w-[44px] min-w-[44px] border-r border-[#DCE3EE] bg-[#FFFBF0] px-1 py-1.5 text-center font-semibold text-[#B45309]">
                        {formatNumberVi(sum?.holidayDays ?? 0)}
                      </td>
                      <td className="tabular-nums sticky right-[91px] z-10 w-[40px] min-w-[40px] border-r border-[#DCE3EE] bg-[#FFF7F3] px-1 py-1.5 text-center font-semibold text-[#C2410C]">
                        {formatNumberVi(sum?.unpaidDays ?? 0)}
                      </td>
                      <td className="tabular-nums sticky right-[51px] z-10 w-[40px] min-w-[40px] border-r border-[#DCE3EE] bg-[#FFFDF2] px-1 py-1.5 text-center font-semibold text-[#92400E]">
                        {sum?.lateCount ?? 0}
                      </td>
                      <td className="sticky right-0 z-10 w-[51px] min-w-[51px] bg-white p-0 text-center group-hover:bg-[#F5F7FA]">
                        <button
                          type="button"
                          onClick={() => openEmployeeOtModal(emp)}
                          title="Xem / nhập giờ OT văn phòng"
                          className={`tabular-nums flex h-8 w-full items-center justify-center text-[11px] font-semibold transition-colors hover:bg-[#FFF1E8] ${totalOt > 0 ? 'text-[#E85D1A]' : 'text-[#94A3B8]'}`}
                        >
                          {totalOt > 0 ? `${formatNumberVi(totalOt)}h` : '—'}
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

      {/* Holiday Modal */}
      <Modal
        open={holidayModalOpen}
        title="Áp dụng ngày lễ cho cả khối văn phòng"
        subtitle="Gán ký hiệu L (Nghỉ lễ có lương) cho tất cả nhân viên đang làm việc vào ngày đã chọn"
        onClose={() => setHolidayModalOpen(false)}
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setHolidayModalOpen(false)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={busyAction === 'holiday' || !holidayDate}
              onClick={() => void handleApplyHoliday()}
              className="rounded-lg bg-[#E85D1A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#CF4F13] disabled:opacity-60"
            >
              {busyAction === 'holiday' ? 'Đang áp dụng...' : 'Áp dụng ký hiệu L'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#0F172A]">
              Chọn ngày lễ trong Tháng {formatMonthVi(month)}
            </label>
            <select
              value={holidayDate}
              onChange={(e) => setHolidayDate(e.target.value)}
              className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
            >
              {monthDates.map((d) => (
                <option key={d} value={d}>
                  {formatDateVi(d)} ({weekdayLabel(d)})
                </option>
              ))}
            </select>
          </div>
          <p className="rounded-lg border border-[#B45309]/25 bg-[#FEF6E6] px-3 py-2 text-[11px] text-[#92400E]">
            Ngày lễ sẽ ghi đè ký hiệu hiện có thành <strong>L</strong> cho các nhân viên đang làm việc hoặc thử việc.
          </p>
        </div>
      </Modal>

      {/* Cell Detail / OT Modal */}
      <Modal
        open={Boolean(detailTarget)}
        title={
          detailTarget
            ? `Chi tiết ô chấm công — ${formatDateVi(detailTarget.workDate)}`
            : 'Chi tiết ô chấm công'
        }
        subtitle={
          detailTarget
            ? employees.find((e) => e.id === detailTarget.employeeId)?.fullName ?? ''
            : ''
        }
        onClose={() => setDetailTarget(null)}
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setDetailTarget(null)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={detailSaving}
              onClick={() => void saveCellDetailModal()}
              className="rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
            >
              {detailSaving ? 'Đang lưu...' : 'Lưu ô công'}
            </button>
          </>
        }
      >
        {detailTarget && (
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#0F172A]">
                Ký hiệu công
              </label>
              <div className="flex flex-wrap gap-1.5">
                {ATTENDANCE_CODES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() =>
                      setDetailTarget((prev) => (prev ? { ...prev, code: c, leaveRequestId: null } : null))
                    }
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-all ${
                      detailTarget.code === c
                        ? 'border-[#1B365D] bg-[#1B365D] text-white'
                        : 'border-[#DCE3EE] bg-white text-[#0F172A] hover:bg-[#F5F7FA]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setDetailTarget((prev) => (prev ? { ...prev, code: null, leaveRequestId: null } : null))
                  }
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                    detailTarget.code === null
                      ? 'border-[#526075] bg-[#F1F5F9] text-[#0F172A]'
                      : 'border-[#DCE3EE] bg-white text-[#526075]'
                  }`}
                >
                  Trống
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#0F172A]">
                  OT thường (h)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={detailTarget.otNormal}
                  onChange={(e) =>
                    setDetailTarget((prev) =>
                      prev ? { ...prev, otNormal: Number.parseFloat(e.target.value) || 0 } : null,
                    )
                  }
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] px-2.5 py-1.5 text-right text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#0F172A]">
                  OT cuối tuần (h)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={detailTarget.otWeekend}
                  onChange={(e) =>
                    setDetailTarget((prev) =>
                      prev ? { ...prev, otWeekend: Number.parseFloat(e.target.value) || 0 } : null,
                    )
                  }
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] px-2.5 py-1.5 text-right text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#0F172A]">
                  OT lễ (h)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={detailTarget.otHoliday}
                  onChange={(e) =>
                    setDetailTarget((prev) =>
                      prev ? { ...prev, otHoliday: Number.parseFloat(e.target.value) || 0 } : null,
                    )
                  }
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] px-2.5 py-1.5 text-right text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">Ghi chú</label>
              <input
                type="text"
                value={detailTarget.note}
                onChange={(e) =>
                  setDetailTarget((prev) => (prev ? { ...prev, note: e.target.value } : null))
                }
                placeholder="Ghi chú thêm cho ngày công này..."
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Employee OT Overview / Editor Modal */}
      <Modal
        open={Boolean(otModalEmp)}
        title={
          otModalEmp
            ? `Giờ tăng ca (OT) — ${otModalEmp.fullName}`
            : 'Giờ tăng ca (OT)'
        }
        subtitle={`Kỳ Tháng ${formatMonthVi(month)}`}
        onClose={() => setOtModalEmp(null)}
        size="md"
        footer={
          <button
            type="button"
            onClick={() => setOtModalEmp(null)}
            className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
          >
            Đóng
          </button>
        }
      >
        {otModalEmp && (() => {
          const empRows = (rowsByEmployee.get(otModalEmp.id) ?? []).filter(
            (r) => r.otNormal > 0 || r.otWeekend > 0 || r.otHoliday > 0,
          );
          return (
            <div className="space-y-4">
              {empRows.length > 0 ? (
                <div className="overflow-hidden rounded-lg border border-[#DCE3EE]">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[#F5F7FA] text-[11px] font-semibold text-[#526075]">
                        <th className="px-3 py-2 text-left">Ngày</th>
                        <th className="px-2 py-2 text-right">OT thường</th>
                        <th className="px-2 py-2 text-right">OT cuối tuần</th>
                        <th className="px-2 py-2 text-right">OT lễ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF3EF]">
                      {empRows.map((r) => (
                        <tr
                          key={r.workDate}
                          onClick={() => selectOtDraftDate(otModalEmp.id, r.workDate)}
                          className="cursor-pointer hover:bg-[#F5F7FA]"
                        >
                          <td className="tabular-nums px-3 py-1.5 font-medium text-[#1B365D]">
                            {formatDateVi(r.workDate)}
                          </td>
                          <td className="tabular-nums px-2 py-1.5 text-right">{r.otNormal || '—'}</td>
                          <td className="tabular-nums px-2 py-1.5 text-right">{r.otWeekend || '—'}</td>
                          <td className="tabular-nums px-2 py-1.5 text-right">{r.otHoliday || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-[#C5D0E0] bg-[#F5F7FA] px-3 py-3 text-center text-xs text-[#526075]">
                  Chưa ghi nhận giờ OT nào trong tháng này.
                </p>
              )}

              {!isLocked && (
                <div className="space-y-3 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA]/60 p-3.5">
                  <div className="text-xs font-semibold text-[#0F172A]">Thêm / sửa giờ OT theo ngày</div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#526075]">Ngày</label>
                      <select
                        value={otDraftDate}
                        onChange={(e) => selectOtDraftDate(otModalEmp.id, e.target.value)}
                        className="w-full rounded-lg border border-[#DCE3EE] bg-white px-2 py-1.5 text-xs outline-none focus:border-[#1B365D]"
                      >
                        {monthDates.map((d) => (
                          <option key={d} value={d}>
                            {formatDateVi(d)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#526075]">OT thường (h)</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={otDraftNormal}
                        onChange={(e) => setOtDraftNormal(Number.parseFloat(e.target.value) || 0)}
                        className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2 py-1.5 text-right text-xs outline-none focus:border-[#1B365D]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#526075]">OT T7/CN (h)</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={otDraftWeekend}
                        onChange={(e) => setOtDraftWeekend(Number.parseFloat(e.target.value) || 0)}
                        className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2 py-1.5 text-right text-xs outline-none focus:border-[#1B365D]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#526075]">OT lễ (h)</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={otDraftHoliday}
                        onChange={(e) => setOtDraftHoliday(Number.parseFloat(e.target.value) || 0)}
                        className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2 py-1.5 text-right text-xs outline-none focus:border-[#1B365D]"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={otDraftNote}
                      onChange={(e) => setOtDraftNote(e.target.value)}
                      placeholder="Ghi chú OT (không bắt buộc)"
                      className="flex-1 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#1B365D]"
                    />
                    <button
                      type="button"
                      disabled={otSaving}
                      onClick={() => void handleSaveEmployeeOtDay()}
                      className="rounded-lg bg-[#1B365D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
                    >
                      {otSaving ? 'Đang lưu...' : 'Lưu OT'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
