import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarCheck,
  Clock,
  Download,
  Lock,
  Paintbrush,
  RefreshCw,
  Save,
  Table2,
} from 'lucide-react';
import { listMonthDates } from '../../shared/date-utils';
import type {
  OutsourcedAttendanceMode,
  OutsourcedDailyRow,
  OutsourcedShiftType,
  OutsourcedSummaryRow,
  Project,
  ProjectPeriodState,
  WorkerProjectAssignment,
} from '../../shared/types';
import {
  ConfirmDialog,
  EmptyState,
  Modal,
  StatusBadge,
  useToast,
} from '../components/ui';
import { formatMonthVi, formatNumberVi, getErrorMessage } from '../lib/format';

export interface ProjectAttendancePageProps {
  month: string;
}

const WEEKDAY_SHORT_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

function weekdayLabel(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return WEEKDAY_SHORT_VI[dow] ?? '';
}

function isSunday(dateIso: string): boolean {
  const [y, m, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 0;
}

function dailyKey(workerId: number, workDate: string): string {
  return `${workerId}|${workDate}`;
}

function shiftDisplayLabel(shift: OutsourcedShiftType): string {
  if (shift === 'day') return 'D';
  if (shift === 'night') return 'N';
  return 'OFF';
}

function shiftCellStyle(shift: OutsourcedShiftType | undefined): string {
  if (shift === 'day') return 'bg-[#EBF2FA] text-[#1B365D] font-bold';
  if (shift === 'night') return 'bg-[#FEF6E6] text-[#B45309] font-bold';
  if (shift === 'off') return 'bg-[#FFF1E8] text-[#C2410C] font-semibold';
  return 'bg-white text-[#94A3B8] hover:bg-[#F5F7FA]';
}

function emptySummaryRow(workerId: number, projectId: number, month: string): OutsourcedSummaryRow {
  return {
    workerId,
    projectId,
    month,
    dayQty: 0,
    nightQty: 0,
    nightShiftCount: null,
    workDaysCount: null,
    otNormal: 0,
    otWeekend: 0,
    otHoliday: 0,
    note: '',
  };
}

function summaryRowsEqual(a: OutsourcedSummaryRow, b: OutsourcedSummaryRow): boolean {
  return (
    (a.dayQty || 0) === (b.dayQty || 0) &&
    (a.nightQty || 0) === (b.nightQty || 0) &&
    (a.nightShiftCount ?? null) === (b.nightShiftCount ?? null) &&
    (a.workDaysCount ?? null) === (b.workDaysCount ?? null) &&
    (a.otNormal || 0) === (b.otNormal || 0) &&
    (a.otWeekend || 0) === (b.otWeekend || 0) &&
    (a.otHoliday || 0) === (b.otHoliday || 0) &&
    (a.note ?? '') === (b.note ?? '')
  );
}

function mergeSavedSummaryFields(
  current: OutsourcedSummaryRow | undefined,
  submitted: OutsourcedSummaryRow,
  saved: OutsourcedSummaryRow,
): OutsourcedSummaryRow {
  if (!current) return { ...saved };
  return {
    ...saved,
    dayQty: (current.dayQty || 0) === (submitted.dayQty || 0) ? saved.dayQty : current.dayQty,
    nightQty:
      (current.nightQty || 0) === (submitted.nightQty || 0) ? saved.nightQty : current.nightQty,
    nightShiftCount:
      (current.nightShiftCount ?? null) === (submitted.nightShiftCount ?? null)
        ? saved.nightShiftCount
        : current.nightShiftCount,
    workDaysCount:
      (current.workDaysCount ?? null) === (submitted.workDaysCount ?? null)
        ? saved.workDaysCount
        : current.workDaysCount,
    otNormal:
      (current.otNormal || 0) === (submitted.otNormal || 0) ? saved.otNormal : current.otNormal,
    otWeekend:
      (current.otWeekend || 0) === (submitted.otWeekend || 0)
        ? saved.otWeekend
        : current.otWeekend,
    otHoliday:
      (current.otHoliday || 0) === (submitted.otHoliday || 0)
        ? saved.otHoliday
        : current.otHoliday,
    note: (current.note ?? '') === (submitted.note ?? '') ? saved.note : current.note,
  };
}

function parseNullableInput(
  raw: string,
): { ok: true; value: number | null } | { ok: false } {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return { ok: true, value: null };
  if (!/^\d+(?:[.,]\d+)?$/.test(cleaned)) return { ok: false };
  const num = Number(cleaned.replace(',', '.'));
  return Number.isFinite(num) ? { ok: true, value: Math.max(0, num) } : { ok: false };
}

function formatNullableValue(val: number | null | undefined): string {
  return val !== null && val !== undefined && Number.isFinite(val) ? String(val) : '';
}

type SummaryRawFields = {
  nightShiftCount?: string;
  workDaysCount?: string;
};

function mergeRawFieldsIfUnchanged(
  current: SummaryRawFields | undefined,
  submittedRaw: SummaryRawFields,
  targetRow: OutsourcedSummaryRow,
): SummaryRawFields {
  const next: SummaryRawFields = { ...(current ?? {}) };
  if (
    submittedRaw.nightShiftCount !== undefined &&
    (current?.nightShiftCount ?? '') === submittedRaw.nightShiftCount
  ) {
    next.nightShiftCount = formatNullableValue(targetRow.nightShiftCount);
  }
  if (
    submittedRaw.workDaysCount !== undefined &&
    (current?.workDaysCount ?? '') === submittedRaw.workDaysCount
  ) {
    next.workDaysCount = formatNullableValue(targetRow.workDaysCount);
  }
  return next;
}

export function ProjectAttendancePage({
  month,
}: ProjectAttendancePageProps): React.ReactElement {
  const toast = useToast();

  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [periodState, setPeriodState] = useState<ProjectPeriodState | null>(null);
  const [roster, setRoster] = useState<WorkerProjectAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  // Daily attendance state
  const [dailyMap, setDailyMap] = useState<Map<string, OutsourcedDailyRow>>(new Map());
  const [editingCell, setEditingCell] = useState<OutsourcedDailyRow | null>(null);
  const [savingCell, setSavingCell] = useState(false);

  // Batch fill modal
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchShift, setBatchShift] = useState<OutsourcedShiftType>('day');
  const [batchQty, setBatchQty] = useState<number>(1);
  const [batchFromDay, setBatchFromDay] = useState<number>(1);
  const [batchToDay, setBatchToDay] = useState<number>(31);
  const [batchSkipSunday, setBatchSkipSunday] = useState(true);
  const [batchWorkerIds, setBatchWorkerIds] = useState<Set<number>>(new Set());
  const [batchSaving, setBatchSaving] = useState(false);

  // Summary attendance state (concurrent-safe drafts + refs + per-worker sequence counter)
  const [savedSummaryMap, setSavedSummaryMap] = useState<Map<number, OutsourcedSummaryRow>>(
    new Map(),
  );
  const [summaryDrafts, setSummaryDrafts] = useState<Map<number, OutsourcedSummaryRow>>(new Map());
  const [summaryRawInputs, setSummaryRawInputs] = useState<Map<number, SummaryRawFields>>(new Map());
  const [savingWorkerId, setSavingWorkerId] = useState<number | null>(null);
  const [savingAllSummary, setSavingAllSummary] = useState(false);
  const pendingSavesRef = useRef<Set<Promise<void>>>(new Set());
  const savedSummaryMapRef = useRef<Map<number, OutsourcedSummaryRow>>(new Map());
  const summaryDraftsRef = useRef<Map<number, OutsourcedSummaryRow>>(new Map());
  const summaryRawInputsRef = useRef<Map<number, SummaryRawFields>>(new Map());
  const saveSeqByWorkerRef = useRef<Map<number, number>>(new Map());
  const loadSeqRef = useRef<number>(0);
  const activeContextRef = useRef<string>('');
  activeContextRef.current = `${selectedProjectId ?? ''}|${month}`;
  savedSummaryMapRef.current = savedSummaryMap;
  summaryDraftsRef.current = summaryDrafts;
  summaryRawInputsRef.current = summaryRawInputs;

  // Mode switch confirmation dialog
  const [modeSwitchTarget, setModeSwitchTarget] = useState<OutsourcedAttendanceMode | null>(null);
  const [switchingMode, setSwitchingMode] = useState(false);

  const monthDates = useMemo(() => listMonthDates(month), [month]);
  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );
  const isHourly = selectedProject?.rateConfig?.calcMode === 'hourly';
  const defaultQtyPerShift = isHourly
    ? (selectedProject?.rateConfig?.hoursPerShift ?? 8)
    : 1;
  const isLocked = periodState?.status === 'locked';
  const activeMode: OutsourcedAttendanceMode = periodState?.attendanceMode ?? 'summary';

  const flushPendingSaves = useCallback(async () => {
    while (pendingSavesRef.current.size > 0) {
      await Promise.allSettled(Array.from(pendingSavesRef.current));
    }
  }, []);

  // Load project list once
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await window.hrApi.listProjects({ status: 'all' });
        if (!active) return;
        setProjects(list);
        setSelectedProjectId((prev) => {
          if (prev !== null && list.some((p) => p.id === prev)) return prev;
          return (list.find((p) => p.status === 'active') ?? list[0])?.id ?? null;
        });
      } catch (err) {
        if (active) toast.error(`Không thể tải danh sách dự án: ${getErrorMessage(err)}`);
      }
    })();
    return () => {
      active = false;
    };
  }, [toast]);

  const loadAttendanceData = useCallback(
    async (projectId: number, targetMonth: string) => {
      const requestSeq = ++loadSeqRef.current;
      const requestContext = `${projectId}|${targetMonth}`;
      setLoading(true);
      try {
        const [pState, assignments, dailyRows, summaryRows] = await Promise.all([
          window.hrApi.getProjectPeriodState(projectId, targetMonth),
          window.hrApi.listWorkerAssignments({ projectId, month: targetMonth }),
          window.hrApi.getOutsourcedDaily(projectId, targetMonth),
          window.hrApi.getOutsourcedSummary(projectId, targetMonth),
        ]);

        if (loadSeqRef.current !== requestSeq || activeContextRef.current !== requestContext) {
          return;
        }

        // Deduplicate roster by workerId (keep latest assignment inside the month)
        const deduped = new Map<number, WorkerProjectAssignment>();
        for (const a of assignments) {
          if (!deduped.has(a.workerId)) deduped.set(a.workerId, a);
        }
        const uniqueRoster = Array.from(deduped.values()).sort((a, b) =>
          (a.workerCode ?? '').localeCompare(b.workerCode ?? '', 'vi'),
        );

        const nextDaily = new Map<string, OutsourcedDailyRow>();
        for (const r of dailyRows) {
          nextDaily.set(dailyKey(r.workerId, r.workDate), r);
        }

        const nextSummary = new Map<number, OutsourcedSummaryRow>();
        const nextRaw = new Map<number, SummaryRawFields>();
        for (const r of uniqueRoster) {
          nextSummary.set(r.workerId, emptySummaryRow(r.workerId, projectId, targetMonth));
        }
        for (const s of summaryRows) {
          nextSummary.set(s.workerId, { ...s });
          nextRaw.set(s.workerId, {
            nightShiftCount: s.nightShiftCount !== null ? String(s.nightShiftCount) : '',
            workDaysCount: s.workDaysCount !== null ? String(s.workDaysCount) : '',
          });
        }

        const nextDrafts = new Map(
          Array.from(nextSummary.entries()).map(([k, v]) => [k, { ...v }]),
        );

        setPeriodState(pState);
        setRoster(uniqueRoster);
        setDailyMap(nextDaily);
        savedSummaryMapRef.current = nextSummary;
        summaryDraftsRef.current = nextDrafts;
        summaryRawInputsRef.current = nextRaw;
        setSavedSummaryMap(nextSummary);
        setSummaryDrafts(nextDrafts);
        setSummaryRawInputs(nextRaw);
      } catch (err) {
        if (loadSeqRef.current === requestSeq) {
          toast.error(`Không thể tải bảng chấm công dự án: ${getErrorMessage(err)}`);
        }
      } finally {
        if (loadSeqRef.current === requestSeq) {
          setLoading(false);
        }
      }
    },
    [toast],
  );

  useEffect(() => {
    setEditingCell(null);
    setBatchOpen(false);
    if (selectedProjectId === null) {
      setLoading(false);
      return;
    }
    void loadAttendanceData(selectedProjectId, month);
  }, [selectedProjectId, month, loadAttendanceData]);

  useEffect(() => {
    setBatchToDay(monthDates.length || 31);
  }, [monthDates.length]);

  const openBatchModal = () => {
    setBatchShift('day');
    setBatchQty(defaultQtyPerShift);
    setBatchFromDay(1);
    setBatchToDay(monthDates.length || 31);
    setBatchSkipSunday(true);
    setBatchWorkerIds(new Set(roster.map((r) => r.workerId)));
    setBatchOpen(true);
  };

  const handleOpenCellEditor = (workerId: number, workDate: string) => {
    if (isLocked || selectedProjectId === null) return;
    const existing = dailyMap.get(dailyKey(workerId, workDate));
    if (existing) {
      setEditingCell({ ...existing });
    } else {
      setEditingCell({
        workerId,
        projectId: selectedProjectId,
        workDate,
        shiftType: 'day',
        dayQty: defaultQtyPerShift,
        nightQty: 0,
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        note: '',
      });
    }
  };

  const handleSaveCell = async () => {
    if (!editingCell || selectedProjectId === null || isLocked) return;
    const payload: OutsourcedDailyRow = {
      ...editingCell,
      projectId: selectedProjectId,
      dayQty: editingCell.shiftType === 'day' ? Math.max(0, editingCell.dayQty || 0) : 0,
      nightQty: editingCell.shiftType === 'night' ? Math.max(0, editingCell.nightQty || 0) : 0,
      otNormal: Math.max(0, editingCell.otNormal || 0),
      otWeekend: Math.max(0, editingCell.otWeekend || 0),
      otHoliday: Math.max(0, editingCell.otHoliday || 0),
    };
    const saveContext = `${selectedProjectId}|${month}`;
    const savePromise = (async () => {
      setSavingCell(true);
      try {
        await window.hrApi.saveOutsourcedDaily([payload]);
        if (activeContextRef.current === saveContext) {
          setDailyMap((prev) => {
            const next = new Map(prev);
            next.set(dailyKey(payload.workerId, payload.workDate), payload);
            return next;
          });
          setEditingCell(null);
        }
        toast.success('Đã lưu chấm công ngày.');
      } catch (err) {
        toast.error(`Không thể lưu chấm công ngày: ${getErrorMessage(err)}`);
      } finally {
        setSavingCell(false);
      }
    })();

    pendingSavesRef.current.add(savePromise);
    void savePromise.finally(() => {
      pendingSavesRef.current.delete(savePromise);
    });
    await savePromise;
  };

  const handleBatchFill = async () => {
    if (selectedProjectId === null || isLocked) return;
    if (batchWorkerIds.size === 0) {
      toast.warning('Vui lòng chọn ít nhất 1 công nhân.');
      return;
    }
    const fromD = Math.max(1, Math.min(batchFromDay, batchToDay));
    const toD = Math.min(monthDates.length, Math.max(batchFromDay, batchToDay));
    const targetDates = monthDates.slice(fromD - 1, toD).filter((d) => !(batchSkipSunday && isSunday(d)));
    if (targetDates.length === 0) {
      toast.warning('Không có ngày hợp lệ trong khoảng đã chọn.');
      return;
    }

    const rows: OutsourcedDailyRow[] = [];
    for (const workerId of batchWorkerIds) {
      for (const workDate of targetDates) {
        const existing = dailyMap.get(dailyKey(workerId, workDate));
        rows.push({
          workerId,
          projectId: selectedProjectId,
          workDate,
          shiftType: batchShift,
          dayQty: batchShift === 'day' ? Math.max(0, batchQty) : 0,
          nightQty: batchShift === 'night' ? Math.max(0, batchQty) : 0,
          // Preserve existing OT hours & notes instead of silently wiping them
          otNormal: existing?.otNormal ?? 0,
          otWeekend: existing?.otWeekend ?? 0,
          otHoliday: existing?.otHoliday ?? 0,
          note: existing?.note ?? '',
        });
      }
    }

    const batchContext = `${selectedProjectId}|${month}`;
    setBatchSaving(true);
    try {
      await window.hrApi.saveOutsourcedDaily(rows);
      if (activeContextRef.current === batchContext) {
        setDailyMap((prev) => {
          const next = new Map(prev);
          for (const r of rows) next.set(dailyKey(r.workerId, r.workDate), r);
          return next;
        });
        setBatchOpen(false);
      }
      toast.success(`Đã điền nhanh ${rows.length} ô chấm công.`);
    } catch (err) {
      toast.error(`Không thể điền nhanh chấm công: ${getErrorMessage(err)}`);
    } finally {
      setBatchSaving(false);
    }
  };

  // Summary concurrent-safe draft helpers
  const getSummaryDraft = (workerId: number): OutsourcedSummaryRow => {
    return (
      summaryDraftsRef.current.get(workerId) ??
      savedSummaryMapRef.current.get(workerId) ??
      emptySummaryRow(workerId, selectedProjectId ?? 0, month)
    );
  };

  const getSummaryRawField = (
    workerId: number,
    field: keyof SummaryRawFields,
  ): string => {
    const rawMap = summaryRawInputsRef.current.get(workerId);
    if (rawMap && rawMap[field] !== undefined) return rawMap[field] ?? '';
    const val = getSummaryDraft(workerId)[field];
    return val !== null && val !== undefined ? String(val) : '';
  };

  const updateSummaryRawField = (
    workerId: number,
    field: keyof SummaryRawFields,
    raw: string,
  ) => {
    const filtered = raw.replace(/[^\d.,]/g, '');
    setSummaryRawInputs((prev) => {
      const next = new Map(prev);
      next.set(workerId, { ...(prev.get(workerId) ?? {}), [field]: filtered });
      summaryRawInputsRef.current = next;
      return next;
    });
  };

  const updateSummaryDraft = (workerId: number, patch: Partial<OutsourcedSummaryRow>) => {
    setSummaryDrafts((prev) => {
      const next = new Map(prev);
      const base =
        prev.get(workerId) ??
        savedSummaryMapRef.current.get(workerId) ??
        emptySummaryRow(workerId, selectedProjectId ?? 0, month);
      next.set(workerId, { ...base, ...patch });
      summaryDraftsRef.current = next;
      return next;
    });
  };

  const commitSummaryRow = (
    workerId: number,
    override?: Partial<OutsourcedSummaryRow>,
  ): Promise<void> => {
    if (isLocked || selectedProjectId === null) return Promise.resolve();
    const rawForWorker = summaryRawInputsRef.current.get(workerId);
    const workerLabel =
      roster.find((r) => r.workerId === workerId)?.workerName ?? `#${workerId}`;
    const parsedOverride: Partial<OutsourcedSummaryRow> = { ...override };
    const submittedRaw: SummaryRawFields = {};

    if (
      rawForWorker?.nightShiftCount !== undefined &&
      parsedOverride.nightShiftCount === undefined
    ) {
      submittedRaw.nightShiftCount = rawForWorker.nightShiftCount;
      const parsedNight = parseNullableInput(rawForWorker.nightShiftCount);
      if (!parsedNight.ok) {
        toast.warning(
          `Số ca đêm của "${workerLabel}" không hợp lệ ("${rawForWorker.nightShiftCount}"). Vui lòng nhập số (vd: 12 hoặc 12,5) hoặc để trống.`,
        );
        return Promise.resolve();
      }
      parsedOverride.nightShiftCount = parsedNight.value;
    }

    if (
      rawForWorker?.workDaysCount !== undefined &&
      parsedOverride.workDaysCount === undefined
    ) {
      submittedRaw.workDaysCount = rawForWorker.workDaysCount;
      const parsedDays = parseNullableInput(rawForWorker.workDaysCount);
      if (!parsedDays.ok) {
        toast.warning(
          `Số ngày đi làm của "${workerLabel}" không hợp lệ ("${rawForWorker.workDaysCount}"). Vui lòng nhập số (vd: 26 hoặc 26,5) hoặc để trống.`,
        );
        return Promise.resolve();
      }
      parsedOverride.workDaysCount = parsedDays.value;
    }

    const baseDraft = getSummaryDraft(workerId);
    const savedBaseline =
      savedSummaryMapRef.current.get(workerId) ?? emptySummaryRow(workerId, selectedProjectId, month);
    const submitted: OutsourcedSummaryRow = {
      ...baseDraft,
      ...parsedOverride,
      workerId,
      projectId: selectedProjectId,
      month,
    };

    // Keep draft synced with parsed raw values
    if (
      submitted.nightShiftCount !== baseDraft.nightShiftCount ||
      submitted.workDaysCount !== baseDraft.workDaysCount
    ) {
      updateSummaryDraft(workerId, {
        nightShiftCount: submitted.nightShiftCount,
        workDaysCount: submitted.workDaysCount,
      });
    }

    if (summaryRowsEqual(submitted, savedBaseline)) {
      if (submittedRaw.nightShiftCount !== undefined || submittedRaw.workDaysCount !== undefined) {
        setSummaryRawInputs((prev) => {
          const next = new Map(prev);
          next.set(
            workerId,
            mergeRawFieldsIfUnchanged(prev.get(workerId), submittedRaw, savedBaseline),
          );
          summaryRawInputsRef.current = next;
          return next;
        });
      }
      return Promise.resolve();
    }

    const saveContext = `${selectedProjectId}|${month}`;
    const seq = (saveSeqByWorkerRef.current.get(workerId) ?? 0) + 1;
    saveSeqByWorkerRef.current.set(workerId, seq);

    const savePromise = (async () => {
      setSavingWorkerId(workerId);
      try {
        await window.hrApi.saveOutsourcedSummary([submitted]);
        if (activeContextRef.current !== saveContext) return;
        // Ignore out-of-order response if a newer save for this worker has started
        if (saveSeqByWorkerRef.current.get(workerId) !== seq) return;
        setSavedSummaryMap((prev) => {
          const next = new Map(prev);
          next.set(workerId, { ...submitted });
          savedSummaryMapRef.current = next;
          return next;
        });
        setSummaryDrafts((prev) => {
          const next = new Map(prev);
          next.set(
            workerId,
            mergeSavedSummaryFields(prev.get(workerId), submitted, submitted),
          );
          summaryDraftsRef.current = next;
          return next;
        });
        setSummaryRawInputs((prev) => {
          const next = new Map(prev);
          next.set(
            workerId,
            mergeRawFieldsIfUnchanged(prev.get(workerId), submittedRaw, submitted),
          );
          summaryRawInputsRef.current = next;
          return next;
        });
      } catch (err) {
        toast.error(`Không thể lưu tổng hợp công: ${getErrorMessage(err)}`);
        if (activeContextRef.current !== saveContext) return;
        if (saveSeqByWorkerRef.current.get(workerId) !== seq) return;
        setSummaryDrafts((prev) => {
          const next = new Map(prev);
          next.set(
            workerId,
            mergeSavedSummaryFields(prev.get(workerId), submitted, savedBaseline),
          );
          summaryDraftsRef.current = next;
          return next;
        });
        setSummaryRawInputs((prev) => {
          const next = new Map(prev);
          next.set(
            workerId,
            mergeRawFieldsIfUnchanged(prev.get(workerId), submittedRaw, savedBaseline),
          );
          summaryRawInputsRef.current = next;
          return next;
        });
      } finally {
        setSavingWorkerId((curr) => (curr === workerId ? null : curr));
      }
    })();

    pendingSavesRef.current.add(savePromise);
    void savePromise.finally(() => {
      pendingSavesRef.current.delete(savePromise);
    });
    return savePromise;
  };

  const handleSaveAllSummary = async () => {
    if (isLocked || selectedProjectId === null) return;
    const saveContext = `${selectedProjectId}|${month}`;
    setSavingAllSummary(true);
    try {
      await flushPendingSaves();
      if (activeContextRef.current !== saveContext) return;
      const dirtyRows: OutsourcedSummaryRow[] = [];
      const submittedRawByWorker = new Map<number, SummaryRawFields>();

      for (const r of roster) {
        const rawForWorker = summaryRawInputsRef.current.get(r.workerId);
        const baseDraft = getSummaryDraft(r.workerId);
        const label = r.workerName ?? `#${r.workerId}`;
        const submittedRaw: SummaryRawFields = {};

        let nightShiftCount = baseDraft.nightShiftCount;
        if (rawForWorker?.nightShiftCount !== undefined) {
          submittedRaw.nightShiftCount = rawForWorker.nightShiftCount;
          const parsedNight = parseNullableInput(rawForWorker.nightShiftCount);
          if (!parsedNight.ok) {
            toast.warning(
              `Số ca đêm của "${label}" không hợp lệ ("${rawForWorker.nightShiftCount}"). Vui lòng kiểm tra trước khi lưu.`,
            );
            return;
          }
          nightShiftCount = parsedNight.value;
        }

        let workDaysCount = baseDraft.workDaysCount;
        if (rawForWorker?.workDaysCount !== undefined) {
          submittedRaw.workDaysCount = rawForWorker.workDaysCount;
          const parsedDays = parseNullableInput(rawForWorker.workDaysCount);
          if (!parsedDays.ok) {
            toast.warning(
              `Số ngày đi làm của "${label}" không hợp lệ ("${rawForWorker.workDaysCount}"). Vui lòng kiểm tra trước khi lưu.`,
            );
            return;
          }
          workDaysCount = parsedDays.value;
        }

        const draft: OutsourcedSummaryRow = {
          ...baseDraft,
          nightShiftCount,
          workDaysCount,
          workerId: r.workerId,
          projectId: selectedProjectId,
          month,
        };
        const baseline =
          savedSummaryMapRef.current.get(r.workerId) ??
          emptySummaryRow(r.workerId, selectedProjectId, month);
        if (!summaryRowsEqual(draft, baseline)) {
          dirtyRows.push(draft);
          submittedRawByWorker.set(r.workerId, submittedRaw);
        }
      }
      if (dirtyRows.length === 0) {
        toast.info('Không có thay đổi chưa lưu.');
        return;
      }
      await window.hrApi.saveOutsourcedSummary(dirtyRows);
      if (activeContextRef.current !== saveContext) return;
      setSavedSummaryMap((prev) => {
        const next = new Map(prev);
        for (const row of dirtyRows) next.set(row.workerId, { ...row });
        savedSummaryMapRef.current = next;
        return next;
      });
      setSummaryDrafts((prev) => {
        const next = new Map(prev);
        for (const row of dirtyRows) {
          next.set(row.workerId, mergeSavedSummaryFields(prev.get(row.workerId), row, row));
        }
        summaryDraftsRef.current = next;
        return next;
      });
      setSummaryRawInputs((prev) => {
        const next = new Map(prev);
        for (const row of dirtyRows) {
          const submittedRaw = submittedRawByWorker.get(row.workerId) ?? {};
          next.set(
            row.workerId,
            mergeRawFieldsIfUnchanged(prev.get(row.workerId), submittedRaw, row),
          );
        }
        summaryRawInputsRef.current = next;
        return next;
      });
      toast.success(`Đã lưu tổng hợp công cho ${dirtyRows.length} công nhân.`);
    } catch (err) {
      toast.error(`Không thể lưu bảng tổng hợp: ${getErrorMessage(err)}`);
    } finally {
      setSavingAllSummary(false);
    }
  };

  const handleConfirmSwitchMode = async (copyFromDaily: boolean) => {
    if (!modeSwitchTarget || selectedProjectId === null) return;
    setSwitchingMode(true);
    try {
      await flushPendingSaves();
      const updated = await window.hrApi.setProjectAttendanceMode(
        selectedProjectId,
        month,
        modeSwitchTarget,
        copyFromDaily,
      );
      setPeriodState(updated);
      setModeSwitchTarget(null);
      await loadAttendanceData(selectedProjectId, month);
      toast.success(
        modeSwitchTarget === 'summary'
          ? copyFromDaily
            ? 'Đã chuyển sang chế độ Tổng hợp kỳ và sao chép tổng từ lưới ngày.'
            : 'Đã chuyển sang chế độ Tổng hợp kỳ.'
          : 'Đã chuyển sang chế độ Theo ngày (1–31).',
      );
    } catch (err) {
      toast.error(`Không thể chuyển chế độ chấm công: ${getErrorMessage(err)}`);
    } finally {
      setSwitchingMode(false);
    }
  };

  const handleExportExcel = async () => {
    if (selectedProjectId === null) return;
    setExporting(true);
    try {
      await flushPendingSaves();
      const res = await window.hrApi.exportReportExcel({
        type: 'project_attendance',
        projectId: selectedProjectId,
        month,
      });
      if (res.cancelled) return;
      if (res.ok) toast.success('Đã xuất Excel bảng chấm công dự án.');
      else toast.error(res.message ?? 'Không thể xuất Excel.');
    } catch (err) {
      toast.error(`Lỗi xuất Excel: ${getErrorMessage(err)}`);
    } finally {
      setExporting(false);
    }
  };

  const dailyTotalsByWorker = useMemo(() => {
    const map = new Map<
      number,
      { dayQty: number; nightQty: number; otTotal: number }
    >();
    for (const r of roster) {
      let dayQty = 0;
      let nightQty = 0;
      let otTotal = 0;
      for (const date of monthDates) {
        const cell = dailyMap.get(dailyKey(r.workerId, date));
        if (!cell) continue;
        dayQty += cell.dayQty || 0;
        nightQty += cell.nightQty || 0;
        otTotal += (cell.otNormal || 0) + (cell.otWeekend || 0) + (cell.otHoliday || 0);
      }
      map.set(r.workerId, { dayQty, nightQty, otTotal });
    }
    return map;
  }, [roster, monthDates, dailyMap]);

  return (
    <div className="mx-auto flex max-w-[1600px] flex-col gap-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#0F172A]">
              Chấm công ca kíp — Tháng {formatMonthVi(month)}
            </h2>
            <p className="text-xs text-[#526075]">
              Hỗ trợ 2 chế độ: Theo ngày (1–31) hoặc Tổng hợp kỳ. Bảng lương &amp; đối chiếu luôn lấy đúng chế độ đang kích hoạt.
            </p>
          </div>
          {periodState && (
            <StatusBadge
              label={isLocked ? 'Kỳ đã chốt' : 'Đang mở (Nháp)'}
              tone={isLocked ? 'danger' : 'success'}
            />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedProjectId === null ? '' : String(selectedProjectId)}
            onChange={(e) =>
              setSelectedProjectId(e.target.value ? Number(e.target.value) : null)
            }
            className="min-w-[240px] rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm font-medium text-[#0F172A] outline-none focus:border-[#1B365D]"
          >
            {projects.length === 0 && <option value="">Chưa có dự án</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={selectedProjectId === null || exporting}
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F5F7FA] disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5 text-[#1B365D]" />
            Xuất Excel
          </button>
        </div>
      </div>

      {/* Locked Period Banner */}
      {isLocked && (
        <div className="flex items-center gap-2 rounded-xl border border-[#C2410C]/25 bg-[#FFF1E8] px-4 py-3 text-xs font-medium text-[#9A3412]">
          <Lock className="h-4 w-4 shrink-0 text-[#C2410C]" />
          Kỳ lương dự án tháng {formatMonthVi(month)} đã chốt. Không thể chỉnh sửa chấm công hoặc chuyển chế độ nhập cho tới khi mở khóa tại màn hình Bảng lương &amp; Chi phí DA.
        </div>
      )}

      {/* Mode Toggle Bar */}
      {selectedProject && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE3EE] bg-white p-3">
          <div className="flex items-center gap-1.5 rounded-lg bg-[#F5F7FA] p-1">
            <button
              type="button"
              disabled={isLocked}
              onClick={() => {
                if (activeMode !== 'daily') setModeSwitchTarget('daily');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeMode === 'daily'
                  ? 'bg-[#1B365D] text-white shadow-sm'
                  : 'text-[#526075] hover:text-[#0F172A] disabled:opacity-60'
              }`}
            >
              <CalendarCheck className="h-3.5 w-3.5" />
              Theo ngày (1–{monthDates.length || 31})
            </button>
            <button
              type="button"
              disabled={isLocked}
              onClick={() => {
                if (activeMode !== 'summary') setModeSwitchTarget('summary');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeMode === 'summary'
                  ? 'bg-[#1B365D] text-white shadow-sm'
                  : 'text-[#526075] hover:text-[#0F172A] disabled:opacity-60'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              Tổng hợp kỳ
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#526075]">
              Đơn vị:{' '}
              <strong className="text-[#0F172A]">
                {isHourly ? `Theo giờ (${selectedProject.rateConfig?.hoursPerShift ?? 8}h/ca)` : 'Theo ca'}
              </strong>{' '}
              · Quân số tháng: <strong className="tabular-nums text-[#0F172A]">{roster.length}</strong>
            </span>
            {activeMode === 'daily' && !isLocked && roster.length > 0 && (
              <button
                type="button"
                onClick={openBatchModal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B365D]/30 bg-[#EBF2FA] px-3 py-1.5 text-xs font-semibold text-[#1B365D] hover:bg-[#1B365D] hover:text-white"
              >
                <Paintbrush className="h-3.5 w-3.5" />
                Điền nhanh ca
              </button>
            )}
            {activeMode === 'summary' && !isLocked && roster.length > 0 && (
              <button
                type="button"
                onClick={() => void handleSaveAllSummary()}
                disabled={savingAllSummary}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                {savingAllSummary ? 'Đang lưu...' : 'Lưu tất cả'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (selectedProjectId !== null) void loadAttendanceData(selectedProjectId, month);
              }}
              className="rounded-lg border border-[#DCE3EE] bg-white p-1.5 text-[#526075] hover:bg-[#F5F7FA]"
              title="Tải lại"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      {!selectedProject ? (
        <EmptyState
          icon={<Clock className="h-5 w-5" />}
          title="Chưa có dự án nào"
          description="Vui lòng tạo dự án ở mục “Bộ phận / Dự án & Đơn giá” trước khi chấm công."
        />
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-[#DCE3EE] bg-white py-16 text-sm text-[#526075]">
          <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
          Đang tải bảng chấm công dự án...
        </div>
      ) : roster.length === 0 ? (
        <EmptyState
          icon={<Clock className="h-5 w-5" />}
          title="Chưa có công nhân nào được phân công trong tháng này"
          description="Hãy thêm công nhân hoặc import danh sách tại mục “Nhân sự theo ca / dự án”."
        />
      ) : activeMode === 'daily' ? (
        /* DAILY GRID 1..31 */
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#526075]">
            <span className="inline-flex items-center gap-1">
              <span className="inline-flex h-5 w-7 items-center justify-center rounded bg-[#EBF2FA] font-bold text-[#1B365D]">
                D
              </span>
              Ca ngày
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-flex h-5 w-7 items-center justify-center rounded bg-[#FEF6E6] font-bold text-[#B45309]">
                N
              </span>
              Ca đêm
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-flex h-5 px-1.5 items-center justify-center rounded bg-[#FFF1E8] font-semibold text-[#C2410C]">
                OFF
              </span>
              Nghỉ
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#E85D1A]" />
              Có giờ tăng ca (OT)
            </span>
          </div>
          <div className="overflow-x-auto rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
            <table className="w-max min-w-full border-collapse text-xs">
              <thead className="bg-[#F5F7FA] text-[#526075]">
                <tr>
                  <th className="sticky left-0 z-20 min-w-[92px] border-r border-b border-[#DCE3EE] bg-[#F5F7FA] px-2.5 py-2 text-left font-semibold">
                    Mã thẻ NM
                  </th>
                  <th className="sticky left-[92px] z-20 min-w-[160px] border-r border-b border-[#DCE3EE] bg-[#F5F7FA] px-2.5 py-2 text-left font-semibold">
                    Họ tên
                  </th>
                  {monthDates.map((dateIso) => {
                    const day = Number(dateIso.slice(8, 10));
                    const sun = isSunday(dateIso);
                    return (
                      <th
                        key={dateIso}
                        className={`min-w-[40px] border-r border-b border-[#DCE3EE] px-1 py-1.5 text-center font-semibold ${
                          sun ? 'bg-[#FFF1E8] text-[#C2410C]' : ''
                        }`}
                      >
                        <div>{day}</div>
                        <div className="text-[10px] font-normal opacity-80">
                          {weekdayLabel(dateIso)}
                        </div>
                      </th>
                    );
                  })}
                  <th className="sticky right-[104px] z-20 min-w-[52px] border-b border-l border-[#DCE3EE] bg-[#F5F7FA] px-1.5 py-2 text-right font-semibold text-[#1B365D]">
                    Ngày
                  </th>
                  <th className="sticky right-[52px] z-20 min-w-[52px] border-b border-l border-[#DCE3EE] bg-[#F5F7FA] px-1.5 py-2 text-right font-semibold text-[#B45309]">
                    Đêm
                  </th>
                  <th className="sticky right-0 z-20 min-w-[52px] border-b border-l border-[#DCE3EE] bg-[#F5F7FA] px-1.5 py-2 text-right font-semibold text-[#E85D1A]">
                    OT
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EE]">
                {roster.map((assign) => {
                  const totals = dailyTotalsByWorker.get(assign.workerId) ?? {
                    dayQty: 0,
                    nightQty: 0,
                    otTotal: 0,
                  };
                  return (
                    <tr key={assign.workerId} className="hover:bg-[#F5F7FA]/60">
                      <td className="sticky left-0 z-10 border-r border-[#DCE3EE] bg-white px-2.5 py-2 font-mono font-semibold text-[#1B365D]">
                        {assign.factoryCardCode || '—'}
                      </td>
                      <td className="sticky left-[92px] z-10 border-r border-[#DCE3EE] bg-white px-2.5 py-2 font-medium text-[#0F172A]">
                        <div className="truncate max-w-[150px]" title={assign.workerName}>
                          {assign.workerName}
                        </div>
                      </td>
                      {monthDates.map((dateIso) => {
                        const cell = dailyMap.get(dailyKey(assign.workerId, dateIso));
                        const hasOt =
                          Boolean(cell) &&
                          ((cell?.otNormal ?? 0) +
                            (cell?.otWeekend ?? 0) +
                            (cell?.otHoliday ?? 0)) >
                            0;
                        return (
                          <td
                            key={dateIso}
                            className="border-r border-[#DCE3EE] p-0 text-center"
                          >
                            <button
                              type="button"
                              disabled={isLocked}
                              onClick={() => handleOpenCellEditor(assign.workerId, dateIso)}
                              title={
                                cell
                                  ? `${shiftDisplayLabel(cell.shiftType)} · Ngày: ${cell.dayQty} · Đêm: ${cell.nightQty} · OT: ${cell.otNormal}/${cell.otWeekend}/${cell.otHoliday}`
                                  : 'Nhấn để nhập công'
                              }
                              className={`relative flex h-10 w-full flex-col items-center justify-center text-[11px] transition-colors disabled:cursor-not-allowed ${shiftCellStyle(cell?.shiftType)}`}
                            >
                              <span>{cell ? shiftDisplayLabel(cell.shiftType) : '·'}</span>
                              {cell && isHourly && cell.shiftType !== 'off' && (
                                <span className="tabular-nums text-[9px] font-normal opacity-80">
                                  {formatNumberVi(
                                    cell.shiftType === 'day' ? cell.dayQty : cell.nightQty,
                                    1,
                                  )}
                                  h
                                </span>
                              )}
                              {hasOt && (
                                <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-[#E85D1A]" />
                              )}
                            </button>
                          </td>
                        );
                      })}
                      <td className="tabular-nums sticky right-[104px] z-10 border-l border-[#DCE3EE] bg-white px-1.5 py-2 text-right font-semibold text-[#1B365D]">
                        {formatNumberVi(totals.dayQty, 1)}
                      </td>
                      <td className="tabular-nums sticky right-[52px] z-10 border-l border-[#DCE3EE] bg-white px-1.5 py-2 text-right font-semibold text-[#B45309]">
                        {formatNumberVi(totals.nightQty, 1)}
                      </td>
                      <td className="tabular-nums sticky right-0 z-10 border-l border-[#DCE3EE] bg-white px-1.5 py-2 text-right font-semibold text-[#E85D1A]">
                        {formatNumberVi(totals.otTotal, 1)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* SUMMARY GRID */
        <div className="overflow-x-auto rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
          <table className="w-full min-w-[1100px] border-collapse text-left text-xs">
            <thead className="border-b border-[#DCE3EE] bg-[#F5F7FA] font-semibold text-[#526075]">
              <tr>
                <th className="px-3 py-3">Mã thẻ NM</th>
                <th className="px-3 py-3">Họ tên</th>
                <th className="px-2.5 py-3 text-right">
                  {isHourly ? 'Giờ ngày' : 'Ca ngày'}
                </th>
                <th className="px-2.5 py-3 text-right">
                  {isHourly ? 'Giờ đêm' : 'Ca đêm'}
                </th>
                <th className="px-2.5 py-3 text-right" title="Dùng tính phụ cấp ca đêm cố định">
                  Số ca đêm
                </th>
                <th className="px-2.5 py-3 text-right" title="Dùng xét chuyên cần & phụ cấp theo ngày">
                  Số ngày đi làm
                </th>
                <th className="px-2.5 py-3 text-right">OT thường (h)</th>
                <th className="px-2.5 py-3 text-right">OT đêm/CN (h)</th>
                <th className="px-2.5 py-3 text-right">OT Lễ (h)</th>
                <th className="px-3 py-3">Ghi chú</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE3EE]">
              {roster.map((assign) => {
                const draft = getSummaryDraft(assign.workerId);
                const isSavingRow = savingWorkerId === assign.workerId;
                return (
                  <tr
                    key={assign.workerId}
                    className={isSavingRow ? 'bg-[#EBF2FA]/40' : 'hover:bg-[#F5F7FA]'}
                  >
                    <td className="px-3 py-2 font-mono font-semibold text-[#1B365D]">
                      {assign.factoryCardCode || '—'}
                    </td>
                    <td className="px-3 py-2 font-medium text-[#0F172A]">
                      {assign.workerName}
                      <div className="text-[10px] text-[#526075]">{assign.workerCode}</div>
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        disabled={isLocked}
                        value={draft.dayQty}
                        onChange={(e) =>
                          updateSummaryDraft(assign.workerId, {
                            dayQty: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        onBlur={() => void commitSummaryRow(assign.workerId)}
                        className="tabular-nums w-20 rounded-md border border-[#DCE3EE] bg-white px-2 py-1.5 text-right outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        disabled={isLocked}
                        value={draft.nightQty}
                        onChange={(e) =>
                          updateSummaryDraft(assign.workerId, {
                            nightQty: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        onBlur={() => void commitSummaryRow(assign.workerId)}
                        className="tabular-nums w-20 rounded-md border border-[#DCE3EE] bg-white px-2 py-1.5 text-right outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="text"
                        inputMode="decimal"
                        disabled={isLocked}
                        placeholder="Tự động"
                        value={getSummaryRawField(assign.workerId, 'nightShiftCount')}
                        onChange={(e) =>
                          updateSummaryRawField(assign.workerId, 'nightShiftCount', e.target.value)
                        }
                        onBlur={() => void commitSummaryRow(assign.workerId)}
                        className="tabular-nums w-20 rounded-md border border-[#DCE3EE] bg-white px-2 py-1.5 text-right outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="text"
                        inputMode="decimal"
                        disabled={isLocked}
                        placeholder="Tự động"
                        value={getSummaryRawField(assign.workerId, 'workDaysCount')}
                        onChange={(e) =>
                          updateSummaryRawField(assign.workerId, 'workDaysCount', e.target.value)
                        }
                        onBlur={() => void commitSummaryRow(assign.workerId)}
                        className="tabular-nums w-20 rounded-md border border-[#DCE3EE] bg-white px-2 py-1.5 text-right outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        disabled={isLocked}
                        value={draft.otNormal}
                        onChange={(e) =>
                          updateSummaryDraft(assign.workerId, {
                            otNormal: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        onBlur={() => void commitSummaryRow(assign.workerId)}
                        className="tabular-nums w-20 rounded-md border border-[#DCE3EE] bg-white px-2 py-1.5 text-right outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        disabled={isLocked}
                        value={draft.otWeekend}
                        onChange={(e) =>
                          updateSummaryDraft(assign.workerId, {
                            otWeekend: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        onBlur={() => void commitSummaryRow(assign.workerId)}
                        className="tabular-nums w-20 rounded-md border border-[#DCE3EE] bg-white px-2 py-1.5 text-right outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        disabled={isLocked}
                        value={draft.otHoliday}
                        onChange={(e) =>
                          updateSummaryDraft(assign.workerId, {
                            otHoliday: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        onBlur={() => void commitSummaryRow(assign.workerId)}
                        className="tabular-nums w-20 rounded-md border border-[#DCE3EE] bg-white px-2 py-1.5 text-right outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="text"
                        disabled={isLocked}
                        value={draft.note}
                        placeholder="Ghi chú..."
                        onChange={(e) =>
                          updateSummaryDraft(assign.workerId, { note: e.target.value })
                        }
                        onBlur={() => void commitSummaryRow(assign.workerId)}
                        className="w-full min-w-[140px] rounded-md border border-[#DCE3EE] bg-white px-2 py-1.5 outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Daily Cell Editor Modal */}
      <Modal
        open={Boolean(editingCell)}
        title="Chấm công chi tiết ngày"
        subtitle={
          editingCell
            ? `${roster.find((r) => r.workerId === editingCell.workerId)?.workerName ?? ''} · Ngày ${editingCell.workDate}`
            : ''
        }
        onClose={() => setEditingCell(null)}
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setEditingCell(null)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={savingCell}
              onClick={() => void handleSaveCell()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              {savingCell ? 'Đang lưu...' : 'Lưu ô công'}
            </button>
          </>
        }
      >
        {editingCell && (
          <div className="space-y-3.5">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#526075]">Loại ca</label>
              <div className="grid grid-cols-3 gap-2">
                {(['day', 'night', 'off'] as OutsourcedShiftType[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() =>
                      setEditingCell((prev) =>
                        prev
                          ? {
                              ...prev,
                              shiftType: st,
                              dayQty:
                                st === 'day'
                                  ? prev.dayQty > 0
                                    ? prev.dayQty
                                    : defaultQtyPerShift
                                  : 0,
                              nightQty:
                                st === 'night'
                                  ? prev.nightQty > 0
                                    ? prev.nightQty
                                    : defaultQtyPerShift
                                  : 0,
                            }
                          : prev,
                      )
                    }
                    className={`rounded-lg border px-3 py-2 text-xs font-bold transition-colors ${
                      editingCell.shiftType === st
                        ? st === 'day'
                          ? 'border-[#1B365D] bg-[#EBF2FA] text-[#1B365D]'
                          : st === 'night'
                            ? 'border-[#B45309] bg-[#FEF6E6] text-[#B45309]'
                            : 'border-[#C2410C] bg-[#FFF1E8] text-[#C2410C]'
                        : 'border-[#DCE3EE] bg-white text-[#526075]'
                    }`}
                  >
                    {shiftDisplayLabel(st)}
                    <div className="text-[10px] font-normal">
                      {st === 'day' ? 'Ca ngày' : st === 'night' ? 'Ca đêm' : 'Nghỉ'}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {editingCell.shiftType !== 'off' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-[#526075]">
                  {isHourly
                    ? `Số giờ làm ${editingCell.shiftType === 'day' ? 'ca ngày' : 'ca đêm'}`
                    : `Số ca ${editingCell.shiftType === 'day' ? 'ngày' : 'đêm'}`}
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={editingCell.shiftType === 'day' ? editingCell.dayQty : editingCell.nightQty}
                  onChange={(e) => {
                    const v = Math.max(0, Number(e.target.value) || 0);
                    setEditingCell((prev) =>
                      prev
                        ? prev.shiftType === 'day'
                          ? { ...prev, dayQty: v }
                          : { ...prev, nightQty: v }
                        : prev,
                    );
                  }}
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-right text-sm outline-none focus:border-[#1B365D]"
                />
              </div>
            )}

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#526075]">
                  OT thường (h)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={editingCell.otNormal}
                  onChange={(e) =>
                    setEditingCell((prev) =>
                      prev ? { ...prev, otNormal: Math.max(0, Number(e.target.value) || 0) } : prev,
                    )
                  }
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] px-2.5 py-1.5 text-right text-sm outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#526075]">
                  OT đêm/CN (h)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={editingCell.otWeekend}
                  onChange={(e) =>
                    setEditingCell((prev) =>
                      prev
                        ? { ...prev, otWeekend: Math.max(0, Number(e.target.value) || 0) }
                        : prev,
                    )
                  }
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] px-2.5 py-1.5 text-right text-sm outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#526075]">
                  OT Lễ (h)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={editingCell.otHoliday}
                  onChange={(e) =>
                    setEditingCell((prev) =>
                      prev
                        ? { ...prev, otHoliday: Math.max(0, Number(e.target.value) || 0) }
                        : prev,
                    )
                  }
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] px-2.5 py-1.5 text-right text-sm outline-none focus:border-[#1B365D]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">Ghi chú</label>
              <input
                type="text"
                value={editingCell.note}
                onChange={(e) =>
                  setEditingCell((prev) => (prev ? { ...prev, note: e.target.value } : prev))
                }
                placeholder="Ghi chú ca kíp..."
                className="w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Batch Fill Modal */}
      <Modal
        open={batchOpen}
        title="Điền nhanh ca hàng loạt"
        subtitle={`Tháng ${formatMonthVi(month)} · ${selectedProject?.name ?? ''}`}
        onClose={() => setBatchOpen(false)}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setBatchOpen(false)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={batchSaving}
              onClick={() => void handleBatchFill()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
            >
              <Paintbrush className="h-4 w-4" />
              {batchSaving ? 'Đang điền...' : 'Áp dụng điền nhanh'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {(['day', 'night', 'off'] as OutsourcedShiftType[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setBatchShift(st);
                  setBatchQty(st === 'off' ? 0 : defaultQtyPerShift);
                }}
                className={`rounded-lg border px-3 py-2 text-xs font-bold ${
                  batchShift === st
                    ? 'border-[#1B365D] bg-[#EBF2FA] text-[#1B365D]'
                    : 'border-[#DCE3EE] bg-white text-[#526075]'
                }`}
              >
                {shiftDisplayLabel(st)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">Từ ngày</label>
              <input
                type="number"
                min="1"
                max={monthDates.length || 31}
                value={batchFromDay}
                onChange={(e) => setBatchFromDay(Number(e.target.value) || 1)}
                className="tabular-nums w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">Đến ngày</label>
              <input
                type="number"
                min="1"
                max={monthDates.length || 31}
                value={batchToDay}
                onChange={(e) => setBatchToDay(Number(e.target.value) || 31)}
                className="tabular-nums w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-sm outline-none focus:border-[#1B365D]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#526075]">
                {isHourly ? 'Giờ/ngày' : 'Ca/ngày'}
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                disabled={batchShift === 'off'}
                value={batchQty}
                onChange={(e) => setBatchQty(Math.max(0, Number(e.target.value) || 0))}
                className="tabular-nums w-full rounded-lg border border-[#DCE3EE] px-3 py-2 text-right text-sm outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-[#0F172A]">
            <input
              type="checkbox"
              checked={batchSkipSunday}
              onChange={(e) => setBatchSkipSunday(e.target.checked)}
              className="h-4 w-4 rounded border-[#C5D0E0] accent-[#1B365D]"
            />
            Bỏ qua ngày Chủ nhật (CN)
          </label>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-[#0F172A]">
                Chọn công nhân ({batchWorkerIds.size}/{roster.length})
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setBatchWorkerIds(new Set(roster.map((r) => r.workerId)))}
                  className="font-medium text-[#1B365D] hover:underline"
                >
                  Chọn hết
                </button>
                <button
                  type="button"
                  onClick={() => setBatchWorkerIds(new Set())}
                  className="font-medium text-[#526075] hover:underline"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>
            <div className="max-h-44 divide-y divide-[#DCE3EE] overflow-y-auto rounded-lg border border-[#DCE3EE]">
              {roster.map((r) => {
                const checked = batchWorkerIds.has(r.workerId);
                return (
                  <label
                    key={r.workerId}
                    className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs hover:bg-[#F5F7FA]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setBatchWorkerIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(r.workerId);
                          else next.delete(r.workerId);
                          return next;
                        });
                      }}
                      className="h-4 w-4 rounded border-[#C5D0E0] accent-[#1B365D]"
                    />
                    <span className="font-mono font-semibold text-[#1B365D]">
                      {r.factoryCardCode || '—'}
                    </span>
                    <span className="font-medium text-[#0F172A]">{r.workerName}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </Modal>

      {/* Switch Mode Confirmation Dialog */}
      {modeSwitchTarget === 'summary' ? (
        <Modal
          open={Boolean(modeSwitchTarget)}
          title="Chuyển sang chế độ Tổng hợp kỳ"
          onClose={() => setModeSwitchTarget(null)}
          size="md"
          footer={
            <>
              <button
                type="button"
                disabled={switchingMode}
                onClick={() => setModeSwitchTarget(null)}
                className="rounded-lg border border-[#DCE3EE] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={switchingMode}
                onClick={() => void handleConfirmSwitchMode(false)}
                className="rounded-lg border border-[#1B365D]/30 bg-[#EBF2FA] px-3.5 py-2 text-xs font-semibold text-[#1B365D] hover:bg-[#d8efe2]"
              >
                Chuyển, không sao chép
              </button>
              <button
                type="button"
                disabled={switchingMode}
                onClick={() => void handleConfirmSwitchMode(true)}
                className="rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2B548E]"
              >
                {switchingMode ? 'Đang chuyển...' : 'Sao chép tổng từ lưới ngày & chuyển'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-relaxed text-[#0F172A]">
            Bạn muốn sao chép tổng số công, ca đêm và giờ OT từ lưới chấm công theo ngày sang bảng <strong>Tổng hợp kỳ</strong> hay chỉ chuyển chế độ?
          </p>
          <p className="mt-2 text-xs text-[#526075]">
            Bảng lương và đối chiếu đối tác sẽ luôn chỉ tính theo chế độ đang kích hoạt (chống cộng trùng).
          </p>
        </Modal>
      ) : (
        <ConfirmDialog
          open={Boolean(modeSwitchTarget)}
          title="Chuyển sang chế độ Theo ngày (1–31)"
          message="Bảng lương và đối chiếu đối tác tháng này sẽ chuyển sang đọc dữ liệu từ lưới chấm công Theo ngày (1–31). Dữ liệu Tổng hợp kỳ vẫn được giữ lại nếu bạn muốn quay về."
          confirmLabel="Chuyển chế độ"
          loading={switchingMode}
          onConfirm={() => void handleConfirmSwitchMode(false)}
          onCancel={() => setModeSwitchTarget(null)}
        />
      )}
    </div>
  );
}
