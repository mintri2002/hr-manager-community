import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  GitCompareArrows,
  Link2,
  Pencil,
  RefreshCw,
  Search,
  Upload,
  UserPlus,
  XCircle,
} from 'lucide-react';
import type {
  DuplicateCardStrategy,
  MatchStatus,
  OutsourcedWorker,
  PartnerColumnMapping,
  PartnerImportPreview,
  PartnerReconciliationRow,
  Project,
  ProjectPeriodState,
  ReconciliationResolution,
} from '../../shared/types';
import {
  ConfirmDialog,
  EmptyState,
  Modal,
  StatusBadge,
  useToast,
} from '../components/ui';
import { formatMonthVi, formatNumberVi, getErrorMessage } from '../lib/format';

export interface PartnerReconciliationPageProps {
  month: string;
}

const MATCH_STATUS_META: Record<
  MatchStatus,
  {
    label: string;
    tone: 'success' | 'danger' | 'warning' | 'neutral';
    rowBg: string;
    borderLeft: string;
  }
> = {
  matched: {
    label: 'Khớp',
    tone: 'success',
    rowBg: 'bg-[#EBF2FA]/70 hover:bg-[#EBF2FA]',
    borderLeft: 'border-l-4 border-l-[#2B548E]',
  },
  mismatch: {
    label: 'Lệch',
    tone: 'danger',
    rowBg: 'bg-[#FFF1E8]/80 hover:bg-[#FFF1E8]',
    borderLeft: 'border-l-4 border-l-[#C2410C]',
  },
  only_vb: {
    label: 'Chỉ có ở nội bộ',
    tone: 'warning',
    rowBg: 'bg-[#FEF6E6]/80 hover:bg-[#FEF6E6]',
    borderLeft: 'border-l-4 border-l-[#B45309]',
  },
  only_partner: {
    label: 'Chỉ có ở Đối tác',
    tone: 'neutral',
    rowBg: 'bg-[#F1F5F9]/85 hover:bg-[#F1F5F9]',
    borderLeft: 'border-l-4 border-l-[#64748B]',
  },
};

function parseStrictDecimal(
  raw: string,
): { ok: true; value: number } | { ok: false } {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return { ok: true, value: 0 };
  if (!/^\d+(?:[.,]\d+)?$/.test(cleaned)) return { ok: false };
  const num = Number(cleaned.replace(',', '.'));
  return Number.isFinite(num) && num >= 0 ? { ok: true, value: num } : { ok: false };
}

function parseStrictNullableDecimal(
  raw: string,
): { ok: true; value: number | null } | { ok: false } {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return { ok: true, value: null };
  if (!/^\d+(?:[.,]\d+)?$/.test(cleaned)) return { ok: false };
  const num = Number(cleaned.replace(',', '.'));
  return Number.isFinite(num) && num >= 0 ? { ok: true, value: num } : { ok: false };
}

function formatNullableRaw(val: number | null | undefined): string {
  return val !== null && val !== undefined && Number.isFinite(val) ? String(val) : '';
}

function formatDelta(partner: number, vb: number): { text: string; isDiff: boolean } {
  const diff = partner - vb;
  if (Math.abs(diff) < 1e-6) return { text: '0', isDiff: false };
  const sign = diff > 0 ? '+' : '−';
  return { text: `${sign}${formatNumberVi(Math.abs(diff))}`, isDiff: true };
}

function contextKey(projectId: number | null, month: string): string {
  return `${projectId ?? 'none'}|${month}`;
}

type FallbackFieldKey = 'workDaysCount' | 'nightShiftCount';

interface InlineDraft {
  workDaysCount?: string;
  nightShiftCount?: string;
  note?: string;
}

interface EditModalState {
  row: PartnerReconciliationRow;
  partnerName: string;
  partnerDayQty: string;
  partnerNightQty: string;
  partnerNightShiftCount: string;
  partnerWorkDaysCount: string;
  partnerOtNormal: string;
  partnerOtWeekend: string;
  partnerOtHoliday: string;
  finalDayQty: string;
  finalNightQty: string;
  finalNightShiftCount: string;
  finalWorkDaysCount: string;
  finalOtNormal: string;
  finalOtWeekend: string;
  finalOtHoliday: string;
  resolution: ReconciliationResolution;
  note: string;
  needsNameConfirm: boolean;
}

const PARTNER_MAPPING_FIELDS: Array<{
  key: Exclude<keyof PartnerColumnMapping, 'sheetName' | 'headerRow'>;
  label: string;
  group: 'identity' | 'core' | 'hourly_optional';
}> = [
  { key: 'factoryCardCodeCol', label: 'Mã thẻ / Chấm công', group: 'identity' },
  { key: 'fullNameCol', label: 'Họ tên', group: 'identity' },
  { key: 'dayQtyCol', label: 'Công / Giờ ngày', group: 'core' },
  { key: 'nightQtyCol', label: 'Công / Giờ đêm', group: 'core' },
  { key: 'otNormalCol', label: 'OT thường (150%)', group: 'core' },
  { key: 'otWeekendCol', label: 'OT Đêm/CN (200%)', group: 'core' },
  { key: 'otHolidayCol', label: 'OT Lễ (300%)', group: 'core' },
  { key: 'workDaysCountCol', label: 'Số ngày đi làm', group: 'hourly_optional' },
  { key: 'nightShiftCountCol', label: 'Số ca đêm', group: 'hourly_optional' },
];

/**
 * ipc-handlers merges `mappingOverride?.<col> ?? savedMapping?.<col> ?? null`.
 * Sending `''` (instead of `null`) prevents stale saved columns from bleeding
 * through when switching sheet/headerRow or explicitly clearing a mapping field.
 */
function buildResetMappingOverride(
  sheetName: string,
  headerRow: number,
): Partial<PartnerColumnMapping> {
  return {
    sheetName,
    headerRow,
    factoryCardCodeCol: '',
    fullNameCol: '',
    dayQtyCol: '',
    nightQtyCol: '',
    nightShiftCountCol: '',
    workDaysCountCol: '',
    otNormalCol: '',
    otWeekendCol: '',
    otHolidayCol: '',
  };
}

function normalizeMappingForPreview(
  mapping: PartnerColumnMapping,
): Partial<PartnerColumnMapping> {
  return {
    sheetName: mapping.sheetName,
    headerRow: mapping.headerRow,
    factoryCardCodeCol: mapping.factoryCardCodeCol ?? '',
    fullNameCol: mapping.fullNameCol ?? '',
    dayQtyCol: mapping.dayQtyCol ?? '',
    nightQtyCol: mapping.nightQtyCol ?? '',
    nightShiftCountCol: mapping.nightShiftCountCol ?? '',
    workDaysCountCol: mapping.workDaysCountCol ?? '',
    otNormalCol: mapping.otNormalCol ?? '',
    otWeekendCol: mapping.otWeekendCol ?? '',
    otHolidayCol: mapping.otHolidayCol ?? '',
  };
}

function normalizeMappingForApply(mapping: PartnerColumnMapping): PartnerColumnMapping {
  const clean = (v: string | null): string | null => (v && v.trim() ? v.trim() : null);
  return {
    sheetName: mapping.sheetName,
    headerRow: Math.max(1, Math.floor(mapping.headerRow || 1)),
    factoryCardCodeCol: clean(mapping.factoryCardCodeCol),
    fullNameCol: clean(mapping.fullNameCol),
    dayQtyCol: clean(mapping.dayQtyCol),
    nightQtyCol: clean(mapping.nightQtyCol),
    nightShiftCountCol: clean(mapping.nightShiftCountCol),
    workDaysCountCol: clean(mapping.workDaysCountCol),
    otNormalCol: clean(mapping.otNormalCol),
    otWeekendCol: clean(mapping.otWeekendCol),
    otHolidayCol: clean(mapping.otHolidayCol),
  };
}

export function PartnerReconciliationPage({
  month,
}: PartnerReconciliationPageProps): React.ReactElement {
  const toast = useToast();

  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [periodState, setPeriodState] = useState<ProjectPeriodState | null>(null);
  const [rows, setRows] = useState<PartnerReconciliationRow[]>([]);
  const rowsRef = useRef<PartnerReconciliationRow[]>([]);
  const rowQueueRef = useRef<Map<number, Promise<void>>>(new Map());
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const setRowsSynced = useCallback((nextRows: PartnerReconciliationRow[]) => {
    rowsRef.current = nextRows;
    setRows(nextRows);
  }, []);

  // Filters
  const [statusFilter, setStatusFilter] = useState<MatchStatus | 'all'>('all');
  const [search, setSearch] = useState('');

  // Inline drafts for fallback hourly fields & notes
  const [drafts, setDrafts] = useState<Map<number, InlineDraft>>(new Map());
  const [savingRowId, setSavingRowId] = useState<number | null>(null);

  // Concurrency & context guards
  const activeContextRef = useRef<string>(contextKey(null, month));
  const pendingSavesRef = useRef<Set<Promise<void>>>(new Set());

  // Import Partner Excel Wizard modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importPreview, setImportPreview] = useState<PartnerImportPreview | null>(null);
  const [importMapping, setImportMapping] = useState<PartnerColumnMapping | null>(null);
  const [headerRowDraft, setHeaderRowDraft] = useState('1');
  const [duplicateStrategy, setDuplicateStrategy] = useState<DuplicateCardStrategy>('sum');
  const [importLoading, setImportLoading] = useState(false);
  const [importApplying, setImportApplying] = useState(false);

  // Link existing worker modal
  const [linkTargetRow, setLinkTargetRow] = useState<PartnerReconciliationRow | null>(null);
  const [allWorkers, setAllWorkers] = useState<OutsourcedWorker[]>([]);
  const [linkSearch, setLinkSearch] = useState('');
  const [selectedLinkWorkerId, setSelectedLinkWorkerId] = useState<number | null>(null);
  const [loadingWorkers, setLoadingWorkers] = useState(false);

  // Manual Edit / Resolve modal
  const [editState, setEditState] = useState<EditModalState | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Bulk resolve confirm
  const [bulkConfirm, setBulkConfirm] = useState<'use_vb' | 'use_partner' | null>(null);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );
  const isLocked = periodState?.status === 'locked';
  const isHourly = selectedProject?.rateConfig?.calcMode === 'hourly';

  useEffect(() => {
    activeContextRef.current = contextKey(selectedProjectId, month);
  }, [selectedProjectId, month]);

  const flushPendingSaves = useCallback(async () => {
    while (pendingSavesRef.current.size > 0) {
      await Promise.allSettled(Array.from(pendingSavesRef.current));
    }
  }, []);

  // Load projects on mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await window.hrApi.listProjects();
        if (!active) return;
        setProjects(list);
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
      setLoading(true);
      try {
        const [state, reconRows] = await Promise.all([
          window.hrApi.getProjectPeriodState(projectId, targetMonth),
          window.hrApi.getReconciliations(projectId, targetMonth),
        ]);
        if (activeContextRef.current !== ctx) return;
        setPeriodState(state);
        setRowsSynced(reconRows);
        setDrafts(new Map());
      } catch (err) {
        if (activeContextRef.current === ctx) {
          toast.error(`Không thể tải dữ liệu đối chiếu: ${getErrorMessage(err)}`);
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
      setRowsSynced([]);
      setDrafts(new Map());
      return;
    }
    void loadContextData(selectedProjectId, month);
  }, [selectedProjectId, month, loadContextData]);

  // Reset modal states if context switches
  useEffect(() => {
    setEditState(null);
    setLinkTargetRow(null);
    setBulkConfirm(null);
    setImportModalOpen(false);
    setImportPreview(null);
    setImportMapping(null);
  }, [selectedProjectId, month]);

  const statusCounts = useMemo(() => {
    const counts = { all: rows.length, matched: 0, mismatch: 0, only_vb: 0, only_partner: 0 };
    for (const r of rows) {
      counts[r.matchStatus] += 1;
    }
    return counts;
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== 'all' && r.matchStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        r.factoryCardCode.toLowerCase().includes(q) ||
        (r.workerCode ?? '').toLowerCase().includes(q) ||
        r.partnerName.toLowerCase().includes(q) ||
        (r.note ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, statusFilter, search]);

  const getFallbackDisplayValue = (
    row: PartnerReconciliationRow,
    field: FallbackFieldKey,
  ): number | null => {
    if (field === 'workDaysCount') {
      return row.finalWorkDaysCount ?? row.partnerWorkDaysCount ?? row.vbWorkDaysCount ?? null;
    }
    return row.finalNightShiftCount ?? row.partnerNightShiftCount ?? row.vbNightShiftCount ?? null;
  };

  const getDraftValue = (row: PartnerReconciliationRow, key: keyof InlineDraft): string => {
    if (row.id !== undefined) {
      const existing = drafts.get(row.id)?.[key];
      if (existing !== undefined) return existing;
    }
    if (key === 'note') return row.note ?? '';
    return formatNullableRaw(getFallbackDisplayValue(row, key));
  };

  const setDraftField = (rowId: number, key: keyof InlineDraft, value: string) => {
    setDrafts((curr) => {
      const next = new Map(curr);
      next.set(rowId, { ...(curr.get(rowId) ?? {}), [key]: value });
      return next;
    });
  };

  const clearDraftFieldIfEqual = (rowId: number, key: keyof InlineDraft, submitted: string) => {
    setDrafts((curr) => {
      const item = curr.get(rowId);
      if (!item || item[key] !== submitted) return curr;
      const next = new Map(curr);
      const updated: InlineDraft = { ...item };
      delete updated[key];
      if (Object.keys(updated).length === 0) {
        next.delete(rowId);
      } else {
        next.set(rowId, updated);
      }
      return next;
    });
  };

  const saveRowUpdate = useCallback(
    (
      updatedRow: PartnerReconciliationRow,
      onDone?: (saved: PartnerReconciliationRow) => void,
    ): Promise<void> => {
      if (isLocked || updatedRow.id === undefined) return Promise.resolve();
      const ctx = contextKey(updatedRow.projectId, updatedRow.month);
      const rowId = updatedRow.id;

      const task = (async () => {
        setSavingRowId(rowId);
        try {
          const saved = await window.hrApi.saveReconciliationRow(updatedRow);
          if (activeContextRef.current !== ctx) return;
          const nextRows = rowsRef.current.map((r) => (r.id === saved.id ? saved : r));
          setRowsSynced(nextRows);
          onDone?.(saved);
        } catch (err) {
          if (activeContextRef.current === ctx) {
            toast.error(`Không thể lưu dòng đối chiếu: ${getErrorMessage(err)}`);
          }
        } finally {
          if (activeContextRef.current === ctx) {
            setSavingRowId((cur) => (cur === rowId ? null : cur));
          }
        }
      })();

      pendingSavesRef.current.add(task);
      void task.finally(() => {
        pendingSavesRef.current.delete(task);
      });
      return task;
    },
    [isLocked, setRowsSynced, toast],
  );

  const enqueueRowUpdate = useCallback(
    (
      rowId: number,
      projectId: number,
      targetMonth: string,
      buildNext: (latest: PartnerReconciliationRow) => PartnerReconciliationRow | null,
      onDone?: (saved: PartnerReconciliationRow) => void,
    ): Promise<void> => {
      if (isLocked) return Promise.resolve();
      const ctx = contextKey(projectId, targetMonth);
      const prev = rowQueueRef.current.get(rowId) ?? Promise.resolve();

      const chained = prev
        .catch(() => {})
        .then(async () => {
          if (activeContextRef.current !== ctx) return;
          const latest = rowsRef.current.find((r) => r.id === rowId);
          if (!latest) return;
          const nextRow = buildNext(latest);
          if (!nextRow) return;
          setSavingRowId(rowId);
          try {
            const saved = await window.hrApi.saveReconciliationRow(nextRow);
            if (activeContextRef.current !== ctx) return;
            const nextRows = rowsRef.current.map((r) => (r.id === saved.id ? saved : r));
            setRowsSynced(nextRows);
            onDone?.(saved);
          } catch (err) {
            if (activeContextRef.current === ctx) {
              toast.error(`Không thể lưu dòng đối chiếu: ${getErrorMessage(err)}`);
            }
          } finally {
            if (activeContextRef.current === ctx) {
              setSavingRowId((cur) => (cur === rowId ? null : cur));
            }
          }
        });

      rowQueueRef.current.set(rowId, chained);
      pendingSavesRef.current.add(chained);
      void chained.finally(() => {
        pendingSavesRef.current.delete(chained);
        if (rowQueueRef.current.get(rowId) === chained) {
          rowQueueRef.current.delete(rowId);
        }
      });
      return chained;
    },
    [isLocked, setRowsSynced, toast],
  );

  const commitInlineFallback = (row: PartnerReconciliationRow, field: FallbackFieldKey) => {
    if (isLocked || row.id === undefined) return;
    const rawDraft = drafts.get(row.id)?.[field];
    if (rawDraft === undefined) return;

    const parsed = parseStrictNullableDecimal(rawDraft);
    if (!parsed.ok) {
      toast.warning(
        field === 'workDaysCount'
          ? 'Số ngày đi làm không hợp lệ (ví dụ: 26 hoặc 26,5).'
          : 'Số ca đêm không hợp lệ (ví dụ: 10 hoặc 10,5).',
      );
      return;
    }

    const rowId = row.id;
    void enqueueRowUpdate(
      rowId,
      row.projectId,
      row.month,
      (latest) => {
        const currentVal = getFallbackDisplayValue(latest, field);
        if (parsed.value === currentVal) {
          clearDraftFieldIfEqual(rowId, field, rawDraft);
          return null;
        }
        const patch: Partial<PartnerReconciliationRow> = {};
        if (field === 'workDaysCount') {
          if (latest.resolution === 'use_partner') {
            patch.partnerWorkDaysCount = parsed.value;
            patch.finalWorkDaysCount = parsed.value;
          } else if (latest.resolution === 'use_vb') {
            patch.vbWorkDaysCount = parsed.value;
            patch.finalWorkDaysCount = parsed.value;
          } else {
            patch.finalWorkDaysCount = parsed.value;
          }
        } else {
          if (latest.resolution === 'use_partner') {
            patch.partnerNightShiftCount = parsed.value;
            patch.finalNightShiftCount = parsed.value;
          } else if (latest.resolution === 'use_vb') {
            patch.vbNightShiftCount = parsed.value;
            patch.finalNightShiftCount = parsed.value;
          } else {
            patch.finalNightShiftCount = parsed.value;
          }
        }
        return { ...latest, ...patch };
      },
      () => {
        clearDraftFieldIfEqual(rowId, field, rawDraft);
      },
    );
  };

  const commitInlineNote = (row: PartnerReconciliationRow) => {
    if (isLocked || row.id === undefined) return;
    const rawDraft = drafts.get(row.id)?.note;
    if (rawDraft === undefined) return;
    const rowId = row.id;
    void enqueueRowUpdate(
      rowId,
      row.projectId,
      row.month,
      (latest) => {
        if (rawDraft === (latest.note ?? '')) {
          clearDraftFieldIfEqual(rowId, 'note', rawDraft);
          return null;
        }
        return { ...latest, note: rawDraft };
      },
      () => {
        clearDraftFieldIfEqual(rowId, 'note', rawDraft);
      },
    );
  };

  const handleQuickResolution = async (
    row: PartnerReconciliationRow,
    resolution: 'use_vb' | 'use_partner',
  ) => {
    if (isLocked || row.id === undefined || row.workerId === null) return;
    const rowId = row.id;
    await flushPendingSaves();
    const latest = rowsRef.current.find((r) => r.id === rowId);
    if (!latest || latest.workerId === null) return;
    await saveRowUpdate({ ...latest, resolution });
  };

  const handleConfirmName = async (row: PartnerReconciliationRow) => {
    if (isLocked || row.id === undefined || row.workerId === null) return;
    const rowId = row.id;
    await flushPendingSaves();
    const latest = rowsRef.current.find((r) => r.id === rowId);
    if (!latest || latest.workerId === null) return;
    await saveRowUpdate({ ...latest, needsNameConfirm: false }, (saved) => {
      toast.success(`Đã xác nhận khớp họ tên cho ${saved.partnerName || saved.factoryCardCode}.`);
    });
  };

  /* ==================== BULK / SYNC / EXPORT / TEMPLATE ==================== */

  const handleBulkResolve = async (resolution: 'use_vb' | 'use_partner') => {
    if (selectedProjectId === null || isLocked) return;
    const ctx = contextKey(selectedProjectId, month);
    setBusyAction('bulk');
    try {
      await flushPendingSaves();
      const updated = await window.hrApi.bulkResolveReconciliations(
        selectedProjectId,
        month,
        resolution,
      );
      if (activeContextRef.current !== ctx) return;
      setRowsSynced(updated);
      setDrafts(new Map());
      setBulkConfirm(null);
      toast.success(
        resolution === 'use_vb'
          ? 'Đã chốt tất cả dòng đã gắn hồ sơ theo số Nội bộ.'
          : 'Đã chốt tất cả dòng có dữ liệu đối tác theo số Đối tác.',
      );
    } catch (err) {
      toast.error(`Không thể chốt hàng loạt: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncFromVb = async () => {
    if (selectedProjectId === null || isLocked) return;
    const ctx = contextKey(selectedProjectId, month);
    setBusyAction('sync');
    try {
      await flushPendingSaves();
      const updated = await window.hrApi.syncReconciliationFromVb(selectedProjectId, month);
      if (activeContextRef.current !== ctx) return;
      setRowsSynced(updated);
      setDrafts(new Map());
      toast.success('Đã đồng bộ lại số công Nội bộ từ bảng chấm công.');
    } catch (err) {
      toast.error(`Không thể đồng bộ từ Nội bộ: ${getErrorMessage(err)}`);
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
        type: 'reconciliation',
        month,
        projectId: selectedProjectId,
      });
      if (res.ok) {
        toast.success(res.message ?? 'Đã xuất biên bản đối chiếu công.');
      } else if (!res.cancelled) {
        toast.error(res.message ?? 'Xuất Excel thất bại.');
      }
    } catch (err) {
      toast.error(`Lỗi khi xuất Excel: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadTemplate = async () => {
    setBusyAction('template');
    try {
      const res = await window.hrApi.downloadExcelTemplate('partner_attendance');
      if (res.ok) {
        toast.success('Đã tải file mẫu Mau_CongDoiTac.xlsx.');
      } else if (!res.cancelled) {
        toast.error(res.message ?? 'Không thể tải file mẫu.');
      }
    } catch (err) {
      toast.error(`Lỗi khi tải file mẫu: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  /* ==================== IMPORT PARTNER EXCEL WIZARD ==================== */

  const handleOpenImportWizard = async () => {
    if (selectedProjectId === null || isLocked) return;
    const ctx = contextKey(selectedProjectId, month);
    setBusyAction('import-pick');
    try {
      await flushPendingSaves();
      const preview = await window.hrApi.previewPartnerExcelImport(selectedProjectId, month);
      if (!preview) return;
      if (activeContextRef.current !== ctx) return;
      setImportPreview(preview);
      setImportMapping({ ...preview.suggestedMapping });
      setHeaderRowDraft(String(preview.suggestedMapping.headerRow || 1));
      setDuplicateStrategy('sum');
      setImportModalOpen(true);
    } catch (err) {
      toast.error(`Không thể đọc file Excel đối tác: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const reloadImportPreview = async (
    filePath: string,
    override: Partial<PartnerColumnMapping>,
    resetFromSuggested: boolean,
  ) => {
    if (selectedProjectId === null) return;
    const ctx = contextKey(selectedProjectId, month);
    setImportLoading(true);
    try {
      const preview = await window.hrApi.previewPartnerExcelImport(
        selectedProjectId,
        month,
        filePath,
        override,
      );
      if (!preview || activeContextRef.current !== ctx) return;
      setImportPreview(preview);
      if (resetFromSuggested) {
        setImportMapping({ ...preview.suggestedMapping });
        setHeaderRowDraft(String(preview.suggestedMapping.headerRow || 1));
      }
    } catch (err) {
      toast.error(`Không thể cập nhật xem trước Excel: ${getErrorMessage(err)}`);
    } finally {
      setImportLoading(false);
    }
  };

  const handleSheetChange = (sheetName: string) => {
    if (!importPreview) return;
    // Explicit auto-detect reset so stale columns from the previous sheet never leak
    const nextHeaderRow = 1;
    setHeaderRowDraft('1');
    void reloadImportPreview(
      importPreview.filePath,
      buildResetMappingOverride(sheetName, nextHeaderRow),
      true,
    );
  };

  const handleApplyHeaderRow = () => {
    if (!importPreview || !importMapping) return;
    const parsed = Number.parseInt(headerRowDraft.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      toast.warning('Dòng tiêu đề phải là số nguyên >= 1.');
      setHeaderRowDraft(String(importMapping.headerRow || 1));
      return;
    }
    if (parsed === importMapping.headerRow) return;
    // Explicit auto-detect reset for the new header row
    void reloadImportPreview(
      importPreview.filePath,
      buildResetMappingOverride(importMapping.sheetName, parsed),
      true,
    );
  };

  const handleColumnMappingChange = (
    field: Exclude<keyof PartnerColumnMapping, 'sheetName' | 'headerRow'>,
    value: string,
  ) => {
    if (!importPreview || !importMapping) return;
    const nextMapping: PartnerColumnMapping = {
      ...importMapping,
      [field]: value || null,
    };
    setImportMapping(nextMapping);
    void reloadImportPreview(
      importPreview.filePath,
      normalizeMappingForPreview(nextMapping),
      false,
    );
  };

  const handleApplyImport = async () => {
    if (selectedProjectId === null || !importPreview || !importMapping) return;
    const cleanMapping = normalizeMappingForApply(importMapping);
    if (!cleanMapping.factoryCardCodeCol && !cleanMapping.fullNameCol) {
      toast.warning('Vui lòng chọn ít nhất cột Mã thẻ / Chấm công hoặc Họ tên.');
      return;
    }
    if (importPreview.rows.length === 0) {
      toast.warning('Không có dòng dữ liệu hợp lệ nào để import.');
      return;
    }

    const ctx = contextKey(selectedProjectId, month);
    setImportApplying(true);
    try {
      await flushPendingSaves();
      const updated = await window.hrApi.applyPartnerExcelImport({
        projectId: selectedProjectId,
        month,
        filePath: importPreview.filePath,
        mapping: cleanMapping,
        duplicateStrategy,
      });
      if (activeContextRef.current !== ctx) return;
      setRowsSynced(updated);
      setDrafts(new Map());
      setImportModalOpen(false);
      setImportPreview(null);
      setImportMapping(null);
      // Reload project so cached partnerColumnMapJson stays fresh
      const list = await window.hrApi.listProjects();
      setProjects(list);
      toast.success(
        `Đã import và đối chiếu ${importPreview.rows.length} dòng từ file đối tác (đã lưu ánh xạ cột cho dự án).`,
      );
    } catch (err) {
      toast.error(`Không thể import file công đối tác: ${getErrorMessage(err)}`);
    } finally {
      setImportApplying(false);
    }
  };

  /* ==================== QUICK CREATE / LINK WORKER ==================== */

  const handleQuickCreateWorker = async (row: PartnerReconciliationRow) => {
    if (isLocked || row.id === undefined) return;
    const rowId = row.id;
    const ctx = contextKey(row.projectId, row.month);
    setBusyAction(`quick-${rowId}`);
    try {
      await flushPendingSaves();
      const latest = rowsRef.current.find((r) => r.id === rowId) ?? row;
      if (!latest.partnerName.trim()) {
        toast.warning(
          'Dòng này chưa có Họ tên. Vui lòng bấm "Sửa chi tiết" để bổ sung Họ tên đối tác trước khi tạo nhanh hồ sơ.',
        );
        return;
      }
      const saved = await window.hrApi.quickCreateWorkerFromReconciliation(rowId);
      if (activeContextRef.current !== ctx) return;
      setRowsSynced(rowsRef.current.map((r) => (r.id === saved.id ? saved : r)));
      toast.success(
        `Đã tạo nhanh hồ sơ công nhân ${saved.workerCode ?? ''} — ${saved.partnerName} và gắn vào đối chiếu.`,
      );
    } catch (err) {
      toast.error(`Không thể tạo nhanh hồ sơ: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenLinkModal = async (row: PartnerReconciliationRow) => {
    if (isLocked || row.id === undefined) return;
    await flushPendingSaves();
    setLinkTargetRow(row);
    setLinkSearch(row.partnerName || row.factoryCardCode || '');
    setSelectedLinkWorkerId(null);
    setLoadingWorkers(true);
    try {
      const list = await window.hrApi.listOutsourcedWorkers();
      setAllWorkers(list);
    } catch (err) {
      toast.error(`Không thể tải danh sách công nhân: ${getErrorMessage(err)}`);
    } finally {
      setLoadingWorkers(false);
    }
  };

  const filteredLinkWorkers = useMemo(() => {
    const q = linkSearch.trim().toLowerCase();
    return allWorkers.filter((w) => {
      if (!q) return true;
      return (
        w.workerCode.toLowerCase().includes(q) ||
        w.fullName.toLowerCase().includes(q) ||
        (w.currentAssignment?.factoryCardCode ?? '').toLowerCase().includes(q) ||
        w.phone.toLowerCase().includes(q)
      );
    });
  }, [allWorkers, linkSearch]);

  const handleConfirmLinkWorker = async () => {
    if (!linkTargetRow || linkTargetRow.id === undefined || selectedLinkWorkerId === null) return;
    const ctx = contextKey(linkTargetRow.projectId, linkTargetRow.month);
    setBusyAction('link-worker');
    try {
      await window.hrApi.linkReconciliationWorker(linkTargetRow.id, selectedLinkWorkerId);
      if (activeContextRef.current !== ctx) return;
      // Reload entire list because backend removes any duplicate only_vb row for the linked worker
      await loadContextData(linkTargetRow.projectId, linkTargetRow.month);
      setLinkTargetRow(null);
      toast.success('Đã ghép dòng đối tác với công nhân có sẵn.');
    } catch (err) {
      toast.error(`Không thể ghép công nhân: ${getErrorMessage(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  /* ==================== MANUAL EDIT / RESOLVE MODAL ==================== */

  const openEditModal = (row: PartnerReconciliationRow) => {
    setEditState({
      row,
      partnerName: row.partnerName ?? '',
      partnerDayQty: String(row.partnerDayQty ?? 0),
      partnerNightQty: String(row.partnerNightQty ?? 0),
      partnerNightShiftCount: formatNullableRaw(row.partnerNightShiftCount),
      partnerWorkDaysCount: formatNullableRaw(row.partnerWorkDaysCount),
      partnerOtNormal: String(row.partnerOtNormal ?? 0),
      partnerOtWeekend: String(row.partnerOtWeekend ?? 0),
      partnerOtHoliday: String(row.partnerOtHoliday ?? 0),
      finalDayQty: String(row.finalDayQty ?? 0),
      finalNightQty: String(row.finalNightQty ?? 0),
      finalNightShiftCount: formatNullableRaw(row.finalNightShiftCount),
      finalWorkDaysCount: formatNullableRaw(row.finalWorkDaysCount),
      finalOtNormal: String(row.finalOtNormal ?? 0),
      finalOtWeekend: String(row.finalOtWeekend ?? 0),
      finalOtHoliday: String(row.finalOtHoliday ?? 0),
      resolution: row.resolution,
      note: row.note ?? '',
      needsNameConfirm: Boolean(row.needsNameConfirm),
    });
  };

  const handleSaveEditModal = async () => {
    if (!editState || isLocked) return;

    const pDay = parseStrictDecimal(editState.partnerDayQty);
    const pNight = parseStrictDecimal(editState.partnerNightQty);
    const pNightCnt = parseStrictNullableDecimal(editState.partnerNightShiftCount);
    const pWorkDays = parseStrictNullableDecimal(editState.partnerWorkDaysCount);
    const pOt1 = parseStrictDecimal(editState.partnerOtNormal);
    const pOt2 = parseStrictDecimal(editState.partnerOtWeekend);
    const pOt3 = parseStrictDecimal(editState.partnerOtHoliday);

    const fDay = parseStrictDecimal(editState.finalDayQty);
    const fNight = parseStrictDecimal(editState.finalNightQty);
    const fNightCnt = parseStrictNullableDecimal(editState.finalNightShiftCount);
    const fWorkDays = parseStrictNullableDecimal(editState.finalWorkDaysCount);
    const fOt1 = parseStrictDecimal(editState.finalOtNormal);
    const fOt2 = parseStrictDecimal(editState.finalOtWeekend);
    const fOt3 = parseStrictDecimal(editState.finalOtHoliday);

    if (
      !pDay.ok || !pNight.ok || !pNightCnt.ok || !pWorkDays.ok ||
      !pOt1.ok || !pOt2.ok || !pOt3.ok ||
      !fDay.ok || !fNight.ok || !fNightCnt.ok || !fWorkDays.ok ||
      !fOt1.ok || !fOt2.ok || !fOt3.ok
    ) {
      toast.warning('Vui lòng kiểm tra lại số công/giờ (chỉ nhập số không âm, vd: 26,5 hoặc 8).');
      return;
    }

    if (editState.resolution === 'manual' && !editState.note.trim()) {
      toast.warning('Vui lòng nhập ghi chú lý do khi chọn Số chốt thủ công.');
      return;
    }

    setSavingEdit(true);
    try {
      await flushPendingSaves();
      const latest =
        editState.row.id !== undefined
          ? (rowsRef.current.find((r) => r.id === editState.row.id) ?? editState.row)
          : editState.row;
      const updated: PartnerReconciliationRow = {
        ...latest,
        partnerName: editState.partnerName.trim(),
        partnerDayQty: pDay.value,
        partnerNightQty: pNight.value,
        partnerNightShiftCount: pNightCnt.value,
        partnerWorkDaysCount: pWorkDays.value,
        partnerOtNormal: pOt1.value,
        partnerOtWeekend: pOt2.value,
        partnerOtHoliday: pOt3.value,
        finalDayQty: fDay.value,
        finalNightQty: fNight.value,
        finalNightShiftCount: fNightCnt.value,
        finalWorkDaysCount: fWorkDays.value,
        finalOtNormal: fOt1.value,
        finalOtWeekend: fOt2.value,
        finalOtHoliday: fOt3.value,
        resolution: editState.resolution,
        note: editState.note.trim(),
        needsNameConfirm: editState.needsNameConfirm,
      };
      await saveRowUpdate(updated, () => {
        setEditState(null);
        toast.success('Đã lưu điều chỉnh đối chiếu.');
      });
    } finally {
      setSavingEdit(false);
    }
  };

  /* ==================== RENDER HELPERS ==================== */

  const renderMetricPair = (
    label: string,
    vb: number,
    partner: number,
    isMismatch: boolean,
  ) => {
    const delta = formatDelta(partner, vb);
    if (!isMismatch && !delta.isDiff) {
      return (
        <div className="text-right tabular-nums text-xs text-[#0F172A]">
          {formatNumberVi(partner)}
        </div>
      );
    }
    return (
      <div className="space-y-0.5 text-right text-[11px] leading-tight tabular-nums">
        <div className="flex items-center justify-end gap-1.5 text-[#526075]">
          <span className="text-[10px]">VB:</span>
          <span className="font-medium text-[#0F172A]">{formatNumberVi(vb)}</span>
        </div>
        <div className="flex items-center justify-end gap-1.5 text-[#526075]">
          <span className="text-[10px]">ĐT:</span>
          <span className="font-medium text-[#0F172A]">{formatNumberVi(partner)}</span>
        </div>
        <div
          className={`flex items-center justify-end gap-1 font-bold ${
            delta.isDiff ? 'text-[#C2410C]' : 'text-[#2B548E]'
          }`}
          title={`Chênh lệch ${label} (Đối tác − Nội bộ)`}
        >
          <span className="text-[10px] font-medium">Δ:</span>
          <span>{delta.text}</span>
        </div>
      </div>
    );
  };

  if (projects.length === 0 && !loading) {
    return (
      <div className="mx-auto max-w-4xl py-8">
        <EmptyState
          icon={<GitCompareArrows className="h-5 w-5" />}
          title="Chưa có bộ phận / dự án nào"
          description="Vui lòng tạo ít nhất một dự án ở màn hình Bộ phận / Dự án & Đơn giá trước khi thực hiện đối chiếu bảng công."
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
            <label htmlFor="recon-project-select" className="text-xs font-semibold text-[#526075]">
              Dự án:
            </label>
            <select
              id="recon-project-select"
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
              label={isLocked ? 'Đã chốt kỳ' : 'Đang mở'}
              tone={isLocked ? 'danger' : 'success'}
            />
          )}
          {selectedProject?.rateConfig && (
            <StatusBadge
              label={isHourly ? 'Tính theo Giờ' : `Tính theo Ca (${selectedProject.rateConfig.hoursPerShift}h)`}
              tone="brand"
            />
          )}
          {periodState && (
            <StatusBadge
              label={periodState.attendanceMode === 'daily' ? 'Nguồn VB: Theo ngày 1–31' : 'Nguồn VB: Tổng hợp kỳ'}
              tone="neutral"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || busyAction !== null}
            onClick={() => void handleDownloadTemplate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#2B548E]" />
            Tải mẫu Excel
          </button>

          <button
            type="button"
            disabled={isLocked || loading || busyAction !== null || selectedProjectId === null}
            onClick={() => void handleOpenImportWizard()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            {busyAction === 'import-pick' ? 'Đang mở file...' : 'Import Excel đối tác'}
          </button>

          <button
            type="button"
            disabled={isLocked || loading || busyAction !== null || rows.length === 0}
            onClick={() => void handleSyncFromVb()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busyAction === 'sync' ? 'animate-spin' : ''}`} />
            Đồng bộ từ VB
          </button>

          <button
            type="button"
            disabled={loading || busyAction !== null || rows.length === 0}
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Xuất Excel đối chiếu
          </button>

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

      {/* Locked Banner */}
      {isLocked && (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#C2410C]/25 bg-[#FFF1E8] px-4 py-2.5 text-xs text-[#9A3412]">
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#C2410C]" />
          <span>
            Kỳ lương dự án <strong>Tháng {formatMonthVi(month)}</strong> đã chốt. Bảng đối chiếu đang
            ở chế độ chỉ đọc; vui lòng mở khóa tại màn hình <strong>Bảng lương & Chi phí</strong> nếu
            cần chỉnh sửa.
          </span>
        </div>
      )}

      {/* Status filter pills + Search + Bulk actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { key: 'all' as const, label: 'Tất cả', count: statusCounts.all, activeClass: 'bg-[#1B365D] text-white border-[#1B365D]' },
            { key: 'mismatch' as const, label: 'Lệch', count: statusCounts.mismatch, activeClass: 'bg-[#C2410C] text-white border-[#C2410C]' },
            { key: 'matched' as const, label: 'Khớp', count: statusCounts.matched, activeClass: 'bg-[#2B548E] text-white border-[#2B548E]' },
            { key: 'only_vb' as const, label: 'Chỉ có ở nội bộ', count: statusCounts.only_vb, activeClass: 'bg-[#B45309] text-white border-[#B45309]' },
            { key: 'only_partner' as const, label: 'Chỉ có ở Đối tác', count: statusCounts.only_partner, activeClass: 'bg-[#475569] text-white border-[#475569]' },
          ].map((pill) => {
            const active = statusFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setStatusFilter(pill.key)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? pill.activeClass
                    : 'border-[#DCE3EE] bg-white text-[#526075] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                }`}
              >
                <span>{pill.label}</span>
                <span className={`tabular-nums rounded-full px-1.5 py-0.2 text-[10px] font-bold ${active ? 'bg-white/25' : 'bg-[#F1F5F9]'}`}>
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#526075]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm mã thẻ, mã NV, họ tên..."
              className="w-56 rounded-lg border border-[#DCE3EE] bg-white py-1.5 pr-3 pl-8 text-xs text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
            />
          </div>

          {!isLocked && rows.length > 0 && (
            <>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setBulkConfirm('use_vb')}
                className="rounded-lg border border-[#2B548E]/30 bg-[#EBF2FA] px-2.5 py-1.5 text-xs font-semibold text-[#1B365D] hover:bg-[#D5ECE0] disabled:opacity-50"
              >
                Lấy tất cả theo VB
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setBulkConfirm('use_partner')}
                className="rounded-lg border border-[#E85D1A]/30 bg-[#FFF1E8] px-2.5 py-1.5 text-xs font-semibold text-[#C2410C] hover:bg-[#FDE4D3] disabled:opacity-50"
              >
                Lấy tất cả theo Đối tác
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Grid */}
      {loading ? (
        <div className="flex items-center justify-center rounded-xl border border-[#DCE3EE] bg-white py-16 text-sm text-[#526075]">
          <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[#1B365D]" />
          Đang tải dữ liệu đối chiếu...
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<GitCompareArrows className="h-5 w-5" />}
          title={`Chưa có dữ liệu đối chiếu Tháng ${formatMonthVi(month)}`}
          description="Tải file Excel bảng công từ bộ phận / đối tác để tự động so khớp với chấm công nội bộ Nội bộ. Khi chưa có đối chiếu, bảng lương dự án sẽ tự lấy số công nội bộ."
          action={
            !isLocked ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadTemplate()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
                >
                  <FileSpreadsheet className="h-4 w-4 text-[#2B548E]" />
                  Tải file mẫu Mau_CongDoiTac.xlsx
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpenImportWizard()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E]"
                >
                  <Upload className="h-4 w-4" />
                  Import Excel đối tác
                </button>
              </div>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1160px] border-collapse text-left text-xs">
              <thead>
                <tr className="bg-[#1B365D] text-white">
                  <th className="px-3 py-2.5 font-semibold">Nhân sự / Mã thẻ</th>
                  <th className="px-2 py-2.5 text-center font-semibold">Trạng thái</th>
                  <th className="px-2 py-2.5 text-right font-semibold">
                    {isHourly ? 'Ngày (h)' : 'Công ngày'}
                  </th>
                  <th className="px-2 py-2.5 text-right font-semibold">
                    {isHourly ? 'Đêm (h)' : 'Công đêm'}
                  </th>
                  <th className="px-2 py-2.5 text-right font-semibold">OT 150%</th>
                  <th className="px-2 py-2.5 text-right font-semibold">OT 200%</th>
                  <th className="px-2 py-2.5 text-right font-semibold">OT 300%</th>
                  {isHourly && (
                    <>
                      <th
                        className="w-24 px-2 py-2.5 text-right font-semibold"
                        title="Dùng xét chuyên cần và phụ cấp theo ngày công (tự fallback từ VB nếu đối tác không có)"
                      >
                        Ngày đi làm
                      </th>
                      <th
                        className="w-20 px-2 py-2.5 text-right font-semibold"
                        title="Dùng tính phụ cấp ca đêm cố định (tự fallback từ VB nếu đối tác không có)"
                      >
                        Số ca đêm
                      </th>
                    </>
                  )}
                  <th className="min-w-[170px] px-2 py-2.5 font-semibold">Chốt tính lương</th>
                  <th className="min-w-[140px] px-2 py-2.5 font-semibold">Ghi chú</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EE]">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isHourly ? 12 : 10}
                      className="px-4 py-10 text-center text-xs text-[#526075]"
                    >
                      Không có dòng nào phù hợp với bộ lọc hiện tại.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const meta = MATCH_STATUS_META[row.matchStatus];
                    const isMismatch = row.matchStatus === 'mismatch';
                    const isOnlyPartner = row.workerId === null;
                    const isSaving = savingRowId === row.id;
                    const hasFallbackWorkDays =
                      isHourly &&
                      row.resolution === 'use_partner' &&
                      row.partnerWorkDaysCount === null &&
                      row.vbWorkDaysCount !== null;
                    const hasFallbackNightShifts =
                      isHourly &&
                      row.resolution === 'use_partner' &&
                      row.partnerNightShiftCount === null &&
                      row.vbNightShiftCount !== null;

                    return (
                      <tr
                        key={row.id ?? row.matchKey}
                        className={`align-top transition-colors ${meta.rowBg} ${meta.borderLeft}`}
                      >
                        {/* Identity */}
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="tabular-nums rounded bg-white/80 px-1.5 py-0.5 text-[11px] font-bold text-[#1B365D] ring-1 ring-[#1B365D]/15">
                              {row.factoryCardCode || '—'}
                            </span>
                            {row.workerCode && (
                              <span className="tabular-nums text-[11px] font-medium text-[#526075]">
                                {row.workerCode}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 font-semibold text-[#0F172A]">
                            {row.partnerName || <span className="italic text-[#64748B]">Chưa rõ họ tên</span>}
                          </div>
                          {isOnlyPartner && (
                            <div className="mt-1 inline-flex items-center gap-1 rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-medium text-[#64748B] ring-1 ring-[#CBD5E1]">
                              Chưa gắn hồ sơ · chưa vào bảng lương
                            </div>
                          )}
                          {row.needsNameConfirm && !isOnlyPartner && (
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <span className="rounded bg-[#FEF6E6] px-1.5 py-0.5 text-[10px] font-medium text-[#B45309] ring-1 ring-[#B45309]/25">
                                Khớp tên không dấu
                              </span>
                              {!isLocked && (
                                <button
                                  type="button"
                                  onClick={() => void handleConfirmName(row)}
                                  className="text-[10px] font-semibold text-[#1B365D] underline hover:text-[#2B548E]"
                                >
                                  Xác nhận đúng
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Status */}
                        <td className="px-2 py-2.5 text-center">
                          <StatusBadge label={meta.label} tone={meta.tone} />
                          {isMismatch && (
                            <div className="mt-1 text-[10px] font-medium text-[#9A3412]">
                              VB | ĐT | Δ
                            </div>
                          )}
                        </td>

                        {/* Quantity comparisons */}
                        <td className="px-2 py-2.5">
                          {renderMetricPair(
                            'ngày',
                            row.vbDayQty,
                            row.partnerDayQty,
                            isMismatch,
                          )}
                        </td>
                        <td className="px-2 py-2.5">
                          {renderMetricPair(
                            'đêm',
                            row.vbNightQty,
                            row.partnerNightQty,
                            isMismatch,
                          )}
                        </td>
                        <td className="px-2 py-2.5">
                          {renderMetricPair(
                            'OT 150%',
                            row.vbOtNormal,
                            row.partnerOtNormal,
                            isMismatch,
                          )}
                        </td>
                        <td className="px-2 py-2.5">
                          {renderMetricPair(
                            'OT 200%',
                            row.vbOtWeekend,
                            row.partnerOtWeekend,
                            isMismatch,
                          )}
                        </td>
                        <td className="px-2 py-2.5">
                          {renderMetricPair(
                            'OT 300%',
                            row.vbOtHoliday,
                            row.partnerOtHoliday,
                            isMismatch,
                          )}
                        </td>

                        {/* Hourly fallback editable inputs */}
                        {isHourly && (
                          <>
                            <td className="px-2 py-2.5">
                              <input
                                type="text"
                                inputMode="decimal"
                                disabled={isLocked || row.id === undefined}
                                value={getDraftValue(row, 'workDaysCount')}
                                onChange={(e) => {
                                  if (row.id !== undefined) {
                                    setDraftField(row.id, 'workDaysCount', e.target.value);
                                  }
                                }}
                                onBlur={() => commitInlineFallback(row, 'workDaysCount')}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.currentTarget.blur();
                                  }
                                }}
                                placeholder="0"
                                className="tabular-nums w-full rounded border border-[#DCE3EE] bg-white px-2 py-1 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                              />
                              {hasFallbackWorkDays && (
                                <div className="mt-0.5 text-right text-[10px] text-[#526075]">
                                  lấy từ nội bộ
                                </div>
                              )}
                            </td>
                            <td className="px-2 py-2.5">
                              <input
                                type="text"
                                inputMode="decimal"
                                disabled={isLocked || row.id === undefined}
                                value={getDraftValue(row, 'nightShiftCount')}
                                onChange={(e) => {
                                  if (row.id !== undefined) {
                                    setDraftField(row.id, 'nightShiftCount', e.target.value);
                                  }
                                }}
                                onBlur={() => commitInlineFallback(row, 'nightShiftCount')}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.currentTarget.blur();
                                  }
                                }}
                                placeholder="0"
                                className="tabular-nums w-full rounded border border-[#DCE3EE] bg-white px-2 py-1 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                              />
                              {hasFallbackNightShifts && (
                                <div className="mt-0.5 text-right text-[10px] text-[#526075]">
                                  lấy từ nội bộ
                                </div>
                              )}
                            </td>
                          </>
                        )}

                        {/* Final Resolution */}
                        <td className="px-2 py-2.5">
                          {isOnlyPartner ? (
                            <div className="text-[11px] text-[#64748B]">
                              <div className="font-medium">
                                ĐT: {formatNumberVi(row.finalDayQty)} / {formatNumberVi(row.finalNightQty)}
                              </div>
                              <div>OT: {formatNumberVi(row.finalOtNormal + row.finalOtWeekend + row.finalOtHoliday)}h</div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex flex-wrap gap-1">
                                <button
                                  type="button"
                                  disabled={isLocked || isSaving}
                                  onClick={() => void handleQuickResolution(row, 'use_vb')}
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                    row.resolution === 'use_vb'
                                      ? 'bg-[#1B365D] text-white'
                                      : 'border border-[#C5D0E0] bg-white text-[#526075] hover:text-[#0F172A]'
                                  } disabled:opacity-50`}
                                >
                                  Theo nội bộ
                                </button>
                                <button
                                  type="button"
                                  disabled={isLocked || isSaving}
                                  onClick={() => void handleQuickResolution(row, 'use_partner')}
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                    row.resolution === 'use_partner'
                                      ? 'bg-[#E85D1A] text-white'
                                      : 'border border-[#C5D0E0] bg-white text-[#526075] hover:text-[#0F172A]'
                                  } disabled:opacity-50`}
                                >
                                  Theo ĐT
                                </button>
                                {row.resolution === 'manual' && (
                                  <span className="rounded bg-[#1D4ED8] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                    Thủ công
                                  </span>
                                )}
                              </div>
                              <div className="tabular-nums text-[11px] font-semibold text-[#0F172A]">
                                Chốt: {formatNumberVi(row.finalDayQty)} / {formatNumberVi(row.finalNightQty)}
                                {row.finalOtNormal + row.finalOtWeekend + row.finalOtHoliday > 0 && (
                                  <span className="ml-1 font-normal text-[#526075]">
                                    (OT {formatNumberVi(row.finalOtNormal + row.finalOtWeekend + row.finalOtHoliday)}h)
                                  </span>
                                )}
                              </div>
                            </div>
                          )}
                        </td>

                        {/* Note */}
                        <td className="px-2 py-2.5">
                          <input
                            type="text"
                            disabled={isLocked || row.id === undefined}
                            value={getDraftValue(row, 'note')}
                            onChange={(e) => {
                              if (row.id !== undefined) {
                                setDraftField(row.id, 'note', e.target.value);
                              }
                            }}
                            onBlur={() => commitInlineNote(row)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            placeholder="Ghi chú..."
                            className="w-full rounded border border-[#DCE3EE] bg-white px-2 py-1 text-xs text-[#0F172A] outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9]"
                          />
                        </td>

                        {/* Actions */}
                        <td className="px-3 py-2.5 text-right">
                          <div className="flex flex-col items-end gap-1">
                            {isOnlyPartner && !isLocked && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyAction !== null}
                                  onClick={() => void handleQuickCreateWorker(row)}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-[#1B365D] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#2B548E] disabled:opacity-50"
                                >
                                  <UserPlus className="h-3 w-3" />
                                  Tạo nhanh hồ sơ
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction !== null}
                                  onClick={() => void handleOpenLinkModal(row)}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-[#C5D0E0] bg-white px-2 py-1 text-[10px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50"
                                >
                                  <Link2 className="h-3 w-3" />
                                  Ghép CN có sẵn
                                </button>
                              </>
                            )}
                            {!isLocked && (
                              <button
                                type="button"
                                onClick={() => openEditModal(row)}
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-[#DCE3EE] bg-white px-2 py-1 text-[10px] font-medium text-[#526075] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
                              >
                                <Pencil className="h-3 w-3" />
                                Sửa chi tiết
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Safety reminder footer */}
          {statusCounts.only_partner > 0 && (
            <div className="flex items-center gap-2 border-t border-[#DCE3EE] bg-[#F1F5F9] px-4 py-2.5 text-xs text-[#475569]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
              <span>
                Đang có <strong>{statusCounts.only_partner} dòng &ldquo;Chỉ có ở Đối tác&rdquo;</strong>{' '}
                chưa gắn hồ sơ công nhân. Các dòng này sẽ <strong>không</strong> được đưa vào bảng lương chi
                trả cho tới khi bạn bấm <strong>Tạo nhanh hồ sơ</strong> hoặc <strong>Ghép CN có sẵn</strong>.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Partner Excel Import Wizard Modal */}
      <Modal
        open={importModalOpen}
        title="Import Excel bảng công đối tác"
        subtitle={importPreview ? importPreview.filePath : ''}
        onClose={() => {
          if (!importApplying) setImportModalOpen(false);
        }}
        size="xl"
        footer={
          <>
            <button
              type="button"
              disabled={importApplying}
              onClick={() => setImportModalOpen(false)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={
                importLoading ||
                importApplying ||
                !importPreview ||
                !importMapping ||
                importPreview.rows.length === 0
              }
              onClick={() => void handleApplyImport()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {importApplying
                ? 'Đang import...'
                : `Import & Đối chiếu (${importPreview?.rows.length ?? 0} dòng)`}
            </button>
          </>
        }
      >
        {importPreview && importMapping && (
          <div className="space-y-4 text-xs">
            {rows.length > 0 && (
              <div className="flex items-start gap-2 rounded-lg border border-[#B45309]/25 bg-[#FEF6E6] px-3 py-2 text-[#92400E]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Tháng {formatMonthVi(month)} hiện đã có <strong>{rows.length} dòng đối chiếu</strong>.
                  Khi bấm Import, dữ liệu đối chiếu mới từ file Excel sẽ thay thế bảng đối chiếu cũ của
                  dự án trong tháng này.
                </span>
              </div>
            )}

            {/* Sheet & Header Row selector */}
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-3.5 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526075]">
                  Chọn Sheet
                </label>
                <select
                  value={importMapping.sheetName}
                  disabled={importLoading}
                  onChange={(e) => handleSheetChange(e.target.value)}
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] outline-none focus:border-[#1B365D]"
                >
                  {importPreview.sheets.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#526075]">
                  Dòng tiêu đề (header row)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    value={headerRowDraft}
                    disabled={importLoading}
                    onChange={(e) => setHeaderRowDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleApplyHeaderRow();
                    }}
                    className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
                  />
                  <button
                    type="button"
                    disabled={importLoading}
                    onClick={handleApplyHeaderRow}
                    className="shrink-0 rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs font-semibold text-[#1B365D] hover:bg-[#EBF2FA]"
                  >
                    Áp dụng
                  </button>
                </div>
              </div>

              <div className="flex flex-col justify-end text-[11px] text-[#526075]">
                <span>
                  Đổi Sheet hoặc Dòng tiêu đề sẽ tự động nhận diện lại cột từ đầu (không giữ cột cũ).
                </span>
              </div>
            </div>

            {/* Column mapping grid */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-[#0F172A]">
                  Ghép cột dữ liệu (được lưu riêng cho dự án {selectedProject?.code})
                </h3>
                {importLoading && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#1B365D]">
                    <RefreshCw className="h-3 w-3 animate-spin" />
                    Đang đọc lại...
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {PARTNER_MAPPING_FIELDS.map((field) => (
                  <div key={field.key}>
                    <label className="mb-1 block text-[11px] font-medium text-[#526075]">
                      {field.label}
                      {field.group === 'identity' && <span className="text-[#C2410C]"> *</span>}
                    </label>
                    <select
                      value={importMapping[field.key] ?? ''}
                      disabled={importLoading}
                      onChange={(e) => handleColumnMappingChange(field.key, e.target.value)}
                      className="w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
                    >
                      <option value="">— Không có —</option>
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

            {/* Duplicate factory_card_code warning */}
            {importPreview.duplicateGroups.length > 0 && (
              <div className="space-y-2 rounded-xl border border-[#C2410C]/35 bg-[#FFF1E8] p-3.5 text-[#9A3412]">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C2410C]" />
                  <div>
                    <div className="font-bold">
                      Phát hiện {importPreview.duplicateGroups.length} mã thẻ / chấm công bị trùng trong file Excel
                    </div>
                    <div className="mt-0.5 text-[11px]">
                      {importPreview.duplicateGroups
                        .map((g) => `${g.normalizedCardCode} (${g.count} dòng)`)
                        .join(', ')}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                  <label
                    className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 transition-colors ${
                      duplicateStrategy === 'sum'
                        ? 'border-[#1B365D] bg-white text-[#0F172A]'
                        : 'border-[#DCE3EE] bg-white/60 text-[#526075]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="duplicateStrategy"
                      value="sum"
                      checked={duplicateStrategy === 'sum'}
                      onChange={() => setDuplicateStrategy('sum')}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-bold text-[#1B365D]">Cộng dồn</div>
                      <div className="text-[11px]">
                        Tự động cộng tổng công ngày/đêm/OT của các dòng trùng mã thẻ thành 1 dòng.
                      </div>
                    </div>
                  </label>

                  <label
                    className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 transition-colors ${
                      duplicateStrategy === 'keep_separate'
                        ? 'border-[#C2410C] bg-white text-[#0F172A]'
                        : 'border-[#DCE3EE] bg-white/60 text-[#526075]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="duplicateStrategy"
                      value="keep_separate"
                      checked={duplicateStrategy === 'keep_separate'}
                      onChange={() => setDuplicateStrategy('keep_separate')}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-bold text-[#C2410C]">Giữ từng dòng</div>
                      <div className="text-[11px]">
                        Giữ riêng từng dòng trùng để kiểm tra thủ công (dòng phụ sẽ ở trạng thái chưa
                        gắn hồ sơ để tránh chi trùng).
                      </div>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {/* Warnings */}
            {importPreview.warnings.length > 0 && (
              <div className="space-y-1 rounded-lg border border-[#B45309]/25 bg-[#FEF6E6] px-3 py-2 text-[11px] text-[#92400E]">
                {importPreview.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Preview Table */}
            <div className="overflow-hidden rounded-lg border border-[#DCE3EE]">
              <div className="flex items-center justify-between border-b border-[#DCE3EE] bg-[#F5F7FA] px-3 py-1.5 text-[11px] font-semibold text-[#526075]">
                <span>Xem trước dữ liệu ({Math.min(20, importPreview.rows.length)} / {importPreview.rows.length} dòng)</span>
              </div>
              <div className="max-h-60 overflow-auto">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead className="sticky top-0 bg-white text-[#526075]">
                    <tr className="border-b border-[#DCE3EE]">
                      <th className="px-2 py-1.5">Dòng</th>
                      <th className="px-2 py-1.5">Mã thẻ NM</th>
                      <th className="px-2 py-1.5">Họ tên</th>
                      <th className="px-2 py-1.5 text-right">Ngày</th>
                      <th className="px-2 py-1.5 text-right">Đêm</th>
                      <th className="px-2 py-1.5 text-right">OT 150%</th>
                      <th className="px-2 py-1.5 text-right">OT 200%</th>
                      <th className="px-2 py-1.5 text-right">OT 300%</th>
                      <th className="px-2 py-1.5 text-right">Ngày đi làm</th>
                      <th className="px-2 py-1.5 text-right">Số ca đêm</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EF] bg-white">
                    {importPreview.rows.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-3 py-6 text-center text-[#526075]">
                          Chưa đọc được dòng dữ liệu nào. Vui lòng kiểm tra dòng tiêu đề và ánh xạ cột.
                        </td>
                      </tr>
                    ) : (
                      importPreview.rows.slice(0, 20).map((r) => (
                        <tr key={r.rowIndex}>
                          <td className="tabular-nums px-2 py-1 text-[#526075]">{r.rowIndex}</td>
                          <td className="tabular-nums px-2 py-1 font-semibold text-[#1B365D]">
                            {r.factoryCardCode || '—'}
                          </td>
                          <td className="px-2 py-1">{r.partnerName || '—'}</td>
                          <td className="tabular-nums px-2 py-1 text-right">{formatNumberVi(r.dayQty)}</td>
                          <td className="tabular-nums px-2 py-1 text-right">{formatNumberVi(r.nightQty)}</td>
                          <td className="tabular-nums px-2 py-1 text-right">{formatNumberVi(r.otNormal)}</td>
                          <td className="tabular-nums px-2 py-1 text-right">{formatNumberVi(r.otWeekend)}</td>
                          <td className="tabular-nums px-2 py-1 text-right">{formatNumberVi(r.otHoliday)}</td>
                          <td className="tabular-nums px-2 py-1 text-right">
                            {r.workDaysCount !== null ? formatNumberVi(r.workDaysCount) : '—'}
                          </td>
                          <td className="tabular-nums px-2 py-1 text-right">
                            {r.nightShiftCount !== null ? formatNumberVi(r.nightShiftCount) : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Link Existing Worker Modal */}
      <Modal
        open={Boolean(linkTargetRow)}
        title="Ghép công nhân có sẵn"
        subtitle={
          linkTargetRow
            ? `Dòng đối tác: ${linkTargetRow.factoryCardCode || 'Chưa có mã thẻ'} — ${linkTargetRow.partnerName || 'Chưa có họ tên'}`
            : ''
        }
        onClose={() => {
          if (busyAction !== 'link-worker') setLinkTargetRow(null);
        }}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setLinkTargetRow(null)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={selectedLinkWorkerId === null || busyAction === 'link-worker'}
              onClick={() => void handleConfirmLinkWorker()}
              className="rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-50"
            >
              {busyAction === 'link-worker' ? 'Đang ghép...' : 'Xác nhận ghép'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#526075]" />
            <input
              type="text"
              value={linkSearch}
              onChange={(e) => setLinkSearch(e.target.value)}
              placeholder="Tìm mã NV, họ tên, mã thẻ, SĐT..."
              className="w-full rounded-lg border border-[#DCE3EE] bg-white py-2 pr-3 pl-8 text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
            />
          </div>

          {loadingWorkers ? (
            <div className="py-6 text-center text-xs text-[#526075]">
              <RefreshCw className="mx-auto mb-1 h-4 w-4 animate-spin text-[#1B365D]" />
              Đang tải danh sách công nhân...
            </div>
          ) : (
            <div className="max-h-72 divide-y divide-[#EEF3EF] overflow-y-auto rounded-lg border border-[#DCE3EE]">
              {filteredLinkWorkers.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-[#526075]">
                  Không tìm thấy công nhân phù hợp.
                </div>
              ) : (
                filteredLinkWorkers.map((w) => {
                  const selected = selectedLinkWorkerId === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setSelectedLinkWorkerId(w.id)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                        selected ? 'bg-[#EBF2FA] text-[#1B365D]' : 'bg-white hover:bg-[#F5F7FA]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold">
                          <span className="tabular-nums mr-1.5">{w.workerCode}</span>
                          {w.fullName}
                        </div>
                        <div className="text-[11px] text-[#526075]">
                          {w.currentAssignment?.projectName
                            ? `${w.currentAssignment.projectName} · Thẻ: ${w.currentAssignment.factoryCardCode || '—'}`
                            : 'Chưa phân công dự án'}
                        </div>
                      </div>
                      {selected && <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2B548E]" />}
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Manual Edit / Resolve Modal */}
      <Modal
        open={Boolean(editState)}
        title="Điều chỉnh & Chốt số công đối chiếu"
        subtitle={
          editState
            ? `${editState.row.factoryCardCode || '—'} · ${editState.row.partnerName || editState.row.workerCode || ''}`
            : ''
        }
        onClose={() => {
          if (!savingEdit) setEditState(null);
        }}
        size="lg"
        footer={
          <>
            <button
              type="button"
              disabled={savingEdit}
              onClick={() => setEditState(null)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={savingEdit}
              onClick={() => void handleSaveEditModal()}
              className="rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-50"
            >
              {savingEdit ? 'Đang lưu...' : 'Lưu thay đổi'}
            </button>
          </>
        }
      >
        {editState && (
          <div className="space-y-4 text-xs">
            {/* Partner name (allows filling missing name before quick-create) */}
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526075]">
                Họ tên đối tác
                {editState.row.workerId === null && (
                  <span className="ml-1 font-normal text-[#64748B]">
                    (cần có để Tạo nhanh hồ sơ công nhân)
                  </span>
                )}
              </label>
              <input
                type="text"
                value={editState.partnerName}
                onChange={(e) => setEditState({ ...editState, partnerName: e.target.value })}
                placeholder="Nhập họ tên công nhân theo bảng công đối tác..."
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
              />
            </div>

            {/* Partner numbers editable (supports manual entry) */}
            <div className="space-y-2 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-3.5">
              <div className="font-bold text-[#0F172A]">Số công phía Đối tác (nhập / sửa trực tiếp)</div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {[
                  { key: 'partnerDayQty' as const, label: isHourly ? 'Giờ ngày' : 'Công ngày' },
                  { key: 'partnerNightQty' as const, label: isHourly ? 'Giờ đêm' : 'Công đêm' },
                  { key: 'partnerOtNormal' as const, label: 'OT 150% (h)' },
                  { key: 'partnerOtWeekend' as const, label: 'OT 200% (h)' },
                  { key: 'partnerOtHoliday' as const, label: 'OT 300% (h)' },
                  { key: 'partnerWorkDaysCount' as const, label: 'Ngày đi làm (tùy chọn)' },
                  { key: 'partnerNightShiftCount' as const, label: 'Số ca đêm (tùy chọn)' },
                ].map((f) => (
                  <div key={f.key}>
                    <label className="mb-1 block text-[11px] font-medium text-[#526075]">
                      {f.label}
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={editState[f.key]}
                      onChange={(e) => setEditState({ ...editState, [f.key]: e.target.value })}
                      className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-right text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Resolution selector */}
            <div className="space-y-2">
              <div className="font-bold text-[#0F172A]">Phương án chốt tính lương</div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { value: 'use_vb' as const, label: 'Lấy theo nội bộ', disabled: editState.row.workerId === null },
                  { value: 'use_partner' as const, label: 'Lấy theo Đối tác', disabled: false },
                  { value: 'manual' as const, label: 'Số chốt thủ công', disabled: editState.row.workerId === null },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={opt.disabled}
                    onClick={() => setEditState({ ...editState, resolution: opt.value })}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      editState.resolution === opt.value
                        ? 'border-[#1B365D] bg-[#EBF2FA] text-[#1B365D]'
                        : 'border-[#DCE3EE] bg-white text-[#526075] hover:bg-[#F1F5F9]'
                    } disabled:opacity-45`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Manual final inputs */}
            {editState.resolution === 'manual' && (
              <div className="space-y-2 rounded-xl border border-[#1D4ED8]/25 bg-[#EFF6FF] p-3.5">
                <div className="font-bold text-[#1E3A8A]">Số công chốt thủ công</div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    { key: 'finalDayQty' as const, label: isHourly ? 'Giờ ngày chốt' : 'Công ngày chốt' },
                    { key: 'finalNightQty' as const, label: isHourly ? 'Giờ đêm chốt' : 'Công đêm chốt' },
                    { key: 'finalOtNormal' as const, label: 'OT 150% chốt' },
                    { key: 'finalOtWeekend' as const, label: 'OT 200% chốt' },
                    { key: 'finalOtHoliday' as const, label: 'OT 300% chốt' },
                    { key: 'finalWorkDaysCount' as const, label: 'Ngày đi làm chốt' },
                    { key: 'finalNightShiftCount' as const, label: 'Số ca đêm chốt' },
                  ].map((f) => (
                    <div key={f.key}>
                      <label className="mb-1 block text-[11px] font-medium text-[#1E40AF]">
                        {f.label}
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={editState[f.key]}
                        onChange={(e) => setEditState({ ...editState, [f.key]: e.target.value })}
                        className="tabular-nums w-full rounded-lg border border-[#BFDBFE] bg-white px-2.5 py-1.5 text-right text-xs text-[#0F172A] outline-none focus:border-[#1D4ED8]"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Reason note */}
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#526075]">
                Ghi chú / Lý do điều chỉnh
                {editState.resolution === 'manual' && <span className="text-[#C2410C]"> *</span>}
              </label>
              <textarea
                rows={2}
                value={editState.note}
                onChange={(e) => setEditState({ ...editState, note: e.target.value })}
                placeholder="Ví dụ: Đã xác nhận lại với quản đốc ca ngày 15..."
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
              />
            </div>

            {editState.row.workerId !== null && editState.row.needsNameConfirm && (
              <label className="flex items-center gap-2 text-xs text-[#0F172A]">
                <input
                  type="checkbox"
                  checked={!editState.needsNameConfirm}
                  onChange={(e) =>
                    setEditState({ ...editState, needsNameConfirm: !e.target.checked })
                  }
                />
                Xác nhận tên đối tác khớp chính xác với hồ sơ công nhân
              </label>
            )}
          </div>
        )}
      </Modal>

      {/* Bulk Resolve Confirm */}
      <ConfirmDialog
        open={bulkConfirm !== null}
        title={
          bulkConfirm === 'use_vb'
            ? 'Chốt tất cả theo số Nội bộ?'
            : 'Chốt tất cả theo số Đối tác?'
        }
        message={
          bulkConfirm === 'use_vb' ? (
            <p>
              Toàn bộ dòng đã gắn hồ sơ công nhân trong dự án{' '}
              <strong>{selectedProject?.name}</strong> (Tháng {formatMonthVi(month)}) sẽ chuyển sang{' '}
              <strong>Lấy theo nội bộ</strong>.
            </p>
          ) : (
            <div className="space-y-2">
              <p>
                Toàn bộ dòng có dữ liệu từ đối tác (và đã gắn hồ sơ) sẽ chuyển sang{' '}
                <strong>Lấy theo Đối tác</strong>.
              </p>
              <p className="flex items-start gap-1.5 rounded-lg border border-[#B45309]/25 bg-[#FEF6E6] px-2.5 py-1.5 text-xs text-[#92400E]">
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Các dòng &ldquo;Chỉ có ở nội bộ&rdquo; và &ldquo;Chỉ có ở Đối tác&rdquo; chưa gắn hồ sơ
                sẽ được giữ nguyên an toàn.
              </p>
            </div>
          )
        }
        confirmLabel="Xác nhận chốt hàng loạt"
        tone={bulkConfirm === 'use_vb' ? 'primary' : 'warning'}
        loading={busyAction === 'bulk'}
        onConfirm={() => {
          if (bulkConfirm) void handleBulkResolve(bulkConfirm);
        }}
        onCancel={() => setBulkConfirm(null)}
      />
    </div>
  );
}
