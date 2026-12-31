import React, { useCallback, useEffect, useState } from 'react';
import appLogoFull from '../assets/app-logo-full.png';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Database,
  DatabaseBackup,
  FolderCog,
  FolderOpen,
  HardDriveDownload,
  History,
  ImagePlus,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  BackupFileInfo,
  BackupStatus,
  RoundingStep,
  WorkSchedule,
} from '../../shared/types';
import { ConfirmDialog, EmptyState, MoneyInput, StatusBadge, useToast } from '../components/ui';
import {
  formatDateTimeVi,
  formatFileSize,
  getErrorMessage,
} from '../lib/format';

export interface SettingsBackupPageProps {
  settings: AppSettings;
  backupStatus: BackupStatus | null;
  onSettingsChanged: (next: AppSettings) => void;
  onBackupStatusChanged: (next: BackupStatus) => void;
  onDataRestored: () => Promise<void>;
}

interface CompanyFormState {
  name: string;
  address: string;
  phone: string;
  taxCode: string;
  logoPath: string | null;
  preparedBy: string;
  directorName: string;
}

interface DefaultsFormState {
  workSchedule: WorkSchedule;
  hoursPerDayOffice: string;
  capOfficeRateRatio: boolean;
  officeOtRateNormal: string;
  officeOtRateWeekend: string;
  officeOtRateHoliday: string;
  lateGraceCount: string;
  lateFinePerTime: number;
  roundingStep: RoundingStep;
  maxBackups: string;
}

function parseDecimalInput(raw: string): number {
  const cleaned = raw.trim().replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return Number.NaN;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function toCompanyForm(s: AppSettings): CompanyFormState {
  return {
    name: s.company.name ?? '',
    address: s.company.address ?? '',
    phone: s.company.phone ?? '',
    taxCode: s.company.taxCode ?? '',
    logoPath: s.company.logoPath ?? null,
    preparedBy: s.company.preparedBy ?? '',
    directorName: s.company.directorName ?? '',
  };
}

function toDefaultsForm(s: AppSettings): DefaultsFormState {
  return {
    workSchedule: s.workSchedule,
    hoursPerDayOffice: String(s.hoursPerDayOffice),
    capOfficeRateRatio: s.capOfficeRateRatio,
    officeOtRateNormal: String(s.officeOtRateNormal),
    officeOtRateWeekend: String(s.officeOtRateWeekend),
    officeOtRateHoliday: String(s.officeOtRateHoliday),
    lateGraceCount: String(s.lateGraceCount),
    lateFinePerTime: s.lateFinePerTime,
    roundingStep: s.roundingStep,
    maxBackups: String(s.maxBackups),
  };
}

type ConfirmActionState =
  | { kind: 'restore_file'; file: BackupFileInfo }
  | { kind: 'restore_pick' }
  | { kind: 'load_demo' }
  | { kind: 'clear_demo' }
  | null;

export function SettingsBackupPage({
  settings,
  backupStatus,
  onSettingsChanged,
  onBackupStatusChanged,
  onDataRestored,
}: SettingsBackupPageProps): React.ReactElement {
  const toast = useToast();

  const [companyForm, setCompanyForm] = useState<CompanyFormState>(() => toCompanyForm(settings));
  const [defaultsForm, setDefaultsForm] = useState<DefaultsFormState>(() => toDefaultsForm(settings));
  const [defaultsErrors, setDefaultsErrors] = useState<Record<string, string>>({});
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);

  const [savingCompany, setSavingCompany] = useState(false);
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [togglingAutoBackup, setTogglingAutoBackup] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [refreshingBackup, setRefreshingBackup] = useState(false);
  const [selectingDir, setSelectingDir] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState>(null);
  const [runningConfirm, setRunningConfirm] = useState(false);

  // Load logo preview safely via main process data URL helper
  useEffect(() => {
    let active = true;
    const path = companyForm.logoPath;
    if (!path) {
      setLogoPreviewUrl(null);
      return;
    }
    (async () => {
      try {
        const dataUrl = await window.hrApi.readLogoDataUrl(path);
        if (active) setLogoPreviewUrl(dataUrl);
      } catch {
        if (active) setLogoPreviewUrl(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [companyForm.logoPath]);

  const refreshBackupStatus = useCallback(async () => {
    setRefreshingBackup(true);
    try {
      const next = await window.hrApi.getBackupStatus();
      onBackupStatusChanged(next);
    } catch (err) {
      toast.error(`Không thể kiểm tra trạng thái sao lưu: ${getErrorMessage(err)}`);
    } finally {
      setRefreshingBackup(false);
    }
  }, [onBackupStatusChanged, toast]);

  const handleSelectLogo = async () => {
    try {
      const selected = await window.hrApi.selectLogoFile();
      if (selected) {
        setCompanyForm((prev) => ({ ...prev, logoPath: selected }));
      }
    } catch (err) {
      toast.error(`Không thể chọn file logo: ${getErrorMessage(err)}`);
    }
  };

  const handleSaveCompany = async () => {
    const trimmedName = companyForm.name.trim();
    if (!trimmedName) {
      toast.warning('Tên công ty không được để trống.');
      return;
    }
    setSavingCompany(true);
    try {
      const next = await window.hrApi.updateSettings({
        company: {
          name: trimmedName,
          address: companyForm.address.trim(),
          phone: companyForm.phone.trim(),
          taxCode: companyForm.taxCode.trim(),
          logoPath: companyForm.logoPath,
          preparedBy: companyForm.preparedBy.trim(),
          directorName: companyForm.directorName.trim(),
        },
      });
      onSettingsChanged(next);
      setCompanyForm(toCompanyForm(next));
      void refreshBackupStatus();
      toast.success('Đã lưu thông tin công ty và chữ ký phiếu lương.');
    } catch (err) {
      toast.error(`Không thể lưu thông tin công ty: ${getErrorMessage(err)}`);
    } finally {
      setSavingCompany(false);
    }
  };

  const handleSaveDefaults = async () => {
    const errors: Record<string, string> = {};

    const hoursPerDay = parseDecimalInput(defaultsForm.hoursPerDayOffice);
    if (!Number.isFinite(hoursPerDay) || hoursPerDay <= 0 || hoursPerDay > 24) {
      errors.hoursPerDayOffice = 'Nhập số giờ hợp lệ (lớn hơn 0 và tối đa 24).';
    }

    const otNormal = parseDecimalInput(defaultsForm.officeOtRateNormal);
    if (!Number.isFinite(otNormal) || otNormal < 0) {
      errors.officeOtRateNormal = 'Hệ số OT thường phải ≥ 0.';
    }

    const otWeekend = parseDecimalInput(defaultsForm.officeOtRateWeekend);
    if (!Number.isFinite(otWeekend) || otWeekend < 0) {
      errors.officeOtRateWeekend = 'Hệ số OT cuối tuần phải ≥ 0.';
    }

    const otHoliday = parseDecimalInput(defaultsForm.officeOtRateHoliday);
    if (!Number.isFinite(otHoliday) || otHoliday < 0) {
      errors.officeOtRateHoliday = 'Hệ số OT ngày lễ phải ≥ 0.';
    }

    const lateGrace = parseDecimalInput(defaultsForm.lateGraceCount);
    if (!Number.isFinite(lateGrace) || lateGrace < 0 || !Number.isInteger(lateGrace)) {
      errors.lateGraceCount = 'Số lần miễn phạt phải là số nguyên ≥ 0.';
    }

    const maxBackups = parseDecimalInput(defaultsForm.maxBackups);
    if (
      !Number.isFinite(maxBackups) ||
      !Number.isInteger(maxBackups) ||
      maxBackups < 1 ||
      maxBackups > 365
    ) {
      errors.maxBackups = 'Số bản sao lưu phải là số nguyên từ 1 đến 365.';
    }

    const lateFine = Number.isFinite(defaultsForm.lateFinePerTime)
      ? Math.max(0, Math.round(defaultsForm.lateFinePerTime))
      : 0;

    setDefaultsErrors(errors);
    if (Object.keys(errors).length > 0) {
      toast.warning('Vui lòng kiểm tra lại các tham số được đánh dấu đỏ.');
      return;
    }

    setSavingDefaults(true);
    try {
      const next = await window.hrApi.updateSettings({
        workSchedule: defaultsForm.workSchedule,
        hoursPerDayOffice: hoursPerDay,
        capOfficeRateRatio: defaultsForm.capOfficeRateRatio,
        officeOtRateNormal: otNormal,
        officeOtRateWeekend: otWeekend,
        officeOtRateHoliday: otHoliday,
        lateGraceCount: lateGrace,
        lateFinePerTime: lateFine,
        roundingStep: defaultsForm.roundingStep,
        maxBackups,
      });
      onSettingsChanged(next);
      setDefaultsForm(toDefaultsForm(next));
      void refreshBackupStatus();
      toast.success('Đã lưu tham số mặc định toàn hệ thống.');
    } catch (err) {
      toast.error(`Không thể lưu tham số: ${getErrorMessage(err)}`);
    } finally {
      setSavingDefaults(false);
    }
  };

  const handleToggleAutoBackup = async (checked: boolean) => {
    setTogglingAutoBackup(true);
    try {
      const next = await window.hrApi.updateSettings({ autoBackupOnClose: checked });
      onSettingsChanged(next);
      void refreshBackupStatus();
      toast.success(
        checked
          ? 'Đã bật tự động sao lưu khi đóng ứng dụng.'
          : 'Đã tắt tự động sao lưu khi đóng ứng dụng.',
      );
    } catch (err) {
      toast.error(`Không thể cập nhật tùy chọn sao lưu: ${getErrorMessage(err)}`);
    } finally {
      setTogglingAutoBackup(false);
    }
  };

  const handleSelectBackupDir = async () => {
    setSelectingDir(true);
    try {
      const res = await window.hrApi.selectBackupDir();
      onBackupStatusChanged(res.status);
      if (res.dir) {
        const nextSettings = await window.hrApi.getSettings();
        onSettingsChanged(nextSettings);
        if (res.ok) {
          toast.success(`Đã cập nhật thư mục sao lưu: ${res.dir}`);
        } else {
          toast.warning(res.status.errorMessage ?? 'Thư mục vừa chọn hiện không có quyền ghi.');
        }
      }
    } catch (err) {
      toast.error(`Không thể chọn thư mục sao lưu: ${getErrorMessage(err)}`);
    } finally {
      setSelectingDir(false);
    }
  };

  const handleBackupNow = async () => {
    setBackingUp(true);
    try {
      const res = await window.hrApi.createBackupNow();
      if (res.ok) {
        toast.success(`Đã sao lưu thành công: ${res.fileName ?? ''}`);
      } else {
        toast.error(res.message ?? 'Sao lưu thất bại.');
      }
      await refreshBackupStatus();
    } catch (err) {
      toast.error(`Lỗi khi sao lưu: ${getErrorMessage(err)}`);
    } finally {
      setBackingUp(false);
    }
  };

  const handleOpenBackupDir = async () => {
    try {
      const res = await window.hrApi.openBackupDir();
      if (!res.ok) {
        toast.error(res.message ?? 'Không thể mở thư mục sao lưu.');
      }
    } catch (err) {
      toast.error(`Không thể mở thư mục sao lưu: ${getErrorMessage(err)}`);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    setRunningConfirm(true);
    try {
      if (confirmAction.kind === 'restore_file') {
        const res = await window.hrApi.restoreBackup(confirmAction.file.filePath);
        if (res.ok) {
          toast.success(res.message ?? 'Khôi phục dữ liệu thành công.');
          await onDataRestored();
          const fresh = await window.hrApi.getSettings();
          setCompanyForm(toCompanyForm(fresh));
          setDefaultsForm(toDefaultsForm(fresh));
        } else {
          toast.error(res.message ?? 'Khôi phục thất bại.');
        }
      } else if (confirmAction.kind === 'restore_pick') {
        const res = await window.hrApi.pickAndRestoreBackup();
        if (res.ok) {
          toast.success(res.message ?? 'Khôi phục dữ liệu thành công.');
          await onDataRestored();
          const fresh = await window.hrApi.getSettings();
          setCompanyForm(toCompanyForm(fresh));
          setDefaultsForm(toDefaultsForm(fresh));
        } else if (res.message === 'Đã hủy chọn file khôi phục.') {
          // User canceled native file picker — keep silent
        } else {
          toast.error(res.message ?? 'File sao lưu không hợp lệ hoặc khôi phục thất bại.');
        }
      } else if (confirmAction.kind === 'load_demo') {
        const res = await window.hrApi.loadDemoData();
        if (res.ok) {
          toast.success(res.message);
          await onDataRestored();
        } else {
          toast.error(res.message);
        }
      } else if (confirmAction.kind === 'clear_demo') {
        const res = await window.hrApi.clearDemoData();
        if (res.ok) {
          toast.success(res.message);
          await onDataRestored();
        } else {
          toast.error(res.message);
        }
      }
      setConfirmAction(null);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setRunningConfirm(false);
    }
  };

  const hasBackupDir = Boolean(backupStatus?.backupDir);
  const isBackupAvailable = Boolean(backupStatus?.isBackupDirAvailable);
  const backupFiles = backupStatus?.files ?? [];

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      {/* ==================== 1. COMPANY INFO & LOGO ==================== */}
      <section className="rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3EE] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EBF2FA] text-[#1B365D]">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                Thông tin công ty &amp; Chữ ký phiếu lương
              </h2>
              <p className="mt-0.5 text-xs text-[#526075]">
                Hiển thị trên đầu trang PDF/Excel phiếu lương và tiêu đề các báo cáo xuất ra.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={savingCompany}
            onClick={() => void handleSaveCompany()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E] disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            {savingCompany ? 'Đang lưu...' : 'Lưu thông tin công ty'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-12">
          {/* Logo picker */}
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-[#C5D0E0] bg-[#F5F7FA] p-4 lg:col-span-3">
            <div className="flex h-28 w-28 items-center justify-center overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-sm">
              {logoPreviewUrl ? (
                <img
                  src={logoPreviewUrl}
                  alt="Logo công ty"
                  className="h-full w-full object-contain p-1.5"
                />
              ) : (
                <img
                  src={appLogoFull}
                  alt="Logo mặc định HR Manager Community"
                  className="h-full w-full object-contain p-2"
                />
              )}
            </div>

            <div className="flex w-full flex-col gap-1.5">
              <button
                type="button"
                onClick={() => void handleSelectLogo()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs font-semibold text-[#1B365D] transition-colors hover:border-[#1B365D]/40 hover:bg-[#EBF2FA]"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                Chọn logo (.png/.jpg)
              </button>
              {companyForm.logoPath && (
                <button
                  type="button"
                  onClick={() => setCompanyForm((prev) => ({ ...prev, logoPath: null }))}
                  className="inline-flex w-full items-center justify-center gap-1 rounded-lg px-3 py-1 text-[11px] font-medium text-[#C2410C] hover:bg-[#FFF1E8]"
                >
                  <X className="h-3 w-3" />
                  Gỡ logo đã chọn
                </button>
              )}
            </div>

            {companyForm.logoPath && (
              <p
                className="w-full break-all text-center font-mono text-[10px] text-[#526075]"
                title={companyForm.logoPath}
              >
                {companyForm.logoPath}
              </p>
            )}
          </div>

          {/* Company fields */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-9">
            <div className="sm:col-span-2">
              <label
                htmlFor="company-name"
                className="mb-1 block text-xs font-semibold text-[#0F172A]"
              >
                Tên công ty <span className="text-[#E85D1A]">*</span>
              </label>
              <input
                id="company-name"
                type="text"
                value={companyForm.name}
                onChange={(e) => setCompanyForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="Công ty của bạn"
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>

            <div>
              <label
                htmlFor="company-tax"
                className="mb-1 block text-xs font-semibold text-[#0F172A]"
              >
                Mã số thuế
              </label>
              <input
                id="company-tax"
                type="text"
                value={companyForm.taxCode}
                onChange={(e) => setCompanyForm((p) => ({ ...p, taxCode: e.target.value }))}
                placeholder="VD: 0312345678"
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>

            <div>
              <label
                htmlFor="company-phone"
                className="mb-1 block text-xs font-semibold text-[#0F172A]"
              >
                Số điện thoại
              </label>
              <input
                id="company-phone"
                type="text"
                value={companyForm.phone}
                onChange={(e) => setCompanyForm((p) => ({ ...p, phone: e.target.value }))}
                placeholder="VD: 028 3812 3456"
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="company-address"
                className="mb-1 block text-xs font-semibold text-[#0F172A]"
              >
                Địa chỉ
              </label>
              <input
                id="company-address"
                type="text"
                value={companyForm.address}
                onChange={(e) => setCompanyForm((p) => ({ ...p, address: e.target.value }))}
                placeholder="Số nhà, đường, phường/xã, tỉnh/thành phố"
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>

            <div>
              <label
                htmlFor="company-prepared-by"
                className="mb-1 block text-xs font-semibold text-[#0F172A]"
              >
                Tên người lập biểu (chữ ký)
              </label>
              <input
                id="company-prepared-by"
                type="text"
                value={companyForm.preparedBy}
                onChange={(e) => setCompanyForm((p) => ({ ...p, preparedBy: e.target.value }))}
                placeholder="VD: Nguyễn Thị Lan"
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>

            <div>
              <label
                htmlFor="company-director"
                className="mb-1 block text-xs font-semibold text-[#0F172A]"
              >
                Tên giám đốc (chữ ký)
              </label>
              <input
                id="company-director"
                type="text"
                value={companyForm.directorName}
                onChange={(e) => setCompanyForm((p) => ({ ...p, directorName: e.target.value }))}
                placeholder="Để trống nếu không in dòng Giám đốc"
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
              />
            </div>
          </div>
        </div>
      </section>

      {/* ==================== 2. GLOBAL SYSTEM DEFAULTS ==================== */}
      <section className="rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3EE] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EBF2FA] text-[#1B365D]">
              <Sliders className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                Tham số mặc định toàn hệ thống
              </h2>
              <p className="mt-0.5 text-xs text-[#526075]">
                Áp dụng cho công thức tính lương văn phòng, quy tắc làm tròn và xoay vòng bản sao lưu.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={savingDefaults}
            onClick={() => void handleSaveDefaults()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E] disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            {savingDefaults ? 'Đang lưu...' : 'Lưu tham số mặc định'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 p-5 md:grid-cols-2 lg:grid-cols-3">
          {/* Work schedule */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
              Lịch làm việc văn phòng
            </label>
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] p-1">
              {(
                [
                  { id: 'mon_sat', label: 'Thứ 2 – Thứ 7' },
                  { id: 'mon_fri', label: 'Thứ 2 – Thứ 6' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDefaultsForm((p) => ({ ...p, workSchedule: opt.id }))}
                  className={`rounded-md px-2.5 py-2 text-xs font-semibold transition-colors ${
                    defaultsForm.workSchedule === opt.id
                      ? 'bg-[#1B365D] text-white shadow-sm'
                      : 'text-[#526075] hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Hours per day */}
          <div>
            <label
              htmlFor="def-hours"
              className="mb-1.5 block text-xs font-semibold text-[#0F172A]"
            >
              Số giờ làm chuẩn / ngày (VP)
            </label>
            <input
              id="def-hours"
              type="text"
              inputMode="decimal"
              value={defaultsForm.hoursPerDayOffice}
              onChange={(e) => {
                setDefaultsForm((p) => ({ ...p, hoursPerDayOffice: e.target.value }));
                setDefaultsErrors((prev) => ({ ...prev, hoursPerDayOffice: '' }));
              }}
              className={`tabular-nums w-full rounded-lg border bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] ${
                defaultsErrors.hoursPerDayOffice ? 'border-[#C2410C]' : 'border-[#DCE3EE]'
              }`}
            />
            {defaultsErrors.hoursPerDayOffice && (
              <p className="mt-1 text-[11px] text-[#C2410C]">{defaultsErrors.hoursPerDayOffice}</p>
            )}
          </div>

          {/* Rounding step */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
              Quy tắc làm tròn lương
            </label>
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] p-1">
              {([1, 1000] as const).map((step) => (
                <button
                  key={step}
                  type="button"
                  onClick={() => setDefaultsForm((p) => ({ ...p, roundingStep: step }))}
                  className={`tabular-nums rounded-md px-2.5 py-2 text-xs font-semibold transition-colors ${
                    defaultsForm.roundingStep === step
                      ? 'bg-[#1B365D] text-white shadow-sm'
                      : 'text-[#526075] hover:text-[#0F172A]'
                  }`}
                >
                  {step === 1 ? '1 ₫' : '1.000 ₫'}
                </button>
              ))}
            </div>
          </div>

          {/* OT rates */}
          <div>
            <label
              htmlFor="def-ot1"
              className="mb-1.5 block text-xs font-semibold text-[#0F172A]"
            >
              Hệ số OT ngày thường (VP)
            </label>
            <input
              id="def-ot1"
              type="text"
              inputMode="decimal"
              value={defaultsForm.officeOtRateNormal}
              onChange={(e) => {
                setDefaultsForm((p) => ({ ...p, officeOtRateNormal: e.target.value }));
                setDefaultsErrors((prev) => ({ ...prev, officeOtRateNormal: '' }));
              }}
              className={`tabular-nums w-full rounded-lg border bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] ${
                defaultsErrors.officeOtRateNormal ? 'border-[#C2410C]' : 'border-[#DCE3EE]'
              }`}
            />
            {defaultsErrors.officeOtRateNormal && (
              <p className="mt-1 text-[11px] text-[#C2410C]">{defaultsErrors.officeOtRateNormal}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="def-ot2"
              className="mb-1.5 block text-xs font-semibold text-[#0F172A]"
            >
              Hệ số OT cuối tuần (VP)
            </label>
            <input
              id="def-ot2"
              type="text"
              inputMode="decimal"
              value={defaultsForm.officeOtRateWeekend}
              onChange={(e) => {
                setDefaultsForm((p) => ({ ...p, officeOtRateWeekend: e.target.value }));
                setDefaultsErrors((prev) => ({ ...prev, officeOtRateWeekend: '' }));
              }}
              className={`tabular-nums w-full rounded-lg border bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] ${
                defaultsErrors.officeOtRateWeekend ? 'border-[#C2410C]' : 'border-[#DCE3EE]'
              }`}
            />
            {defaultsErrors.officeOtRateWeekend && (
              <p className="mt-1 text-[11px] text-[#C2410C]">
                {defaultsErrors.officeOtRateWeekend}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="def-ot3"
              className="mb-1.5 block text-xs font-semibold text-[#0F172A]"
            >
              Hệ số OT ngày lễ (VP)
            </label>
            <input
              id="def-ot3"
              type="text"
              inputMode="decimal"
              value={defaultsForm.officeOtRateHoliday}
              onChange={(e) => {
                setDefaultsForm((p) => ({ ...p, officeOtRateHoliday: e.target.value }));
                setDefaultsErrors((prev) => ({ ...prev, officeOtRateHoliday: '' }));
              }}
              className={`tabular-nums w-full rounded-lg border bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] ${
                defaultsErrors.officeOtRateHoliday ? 'border-[#C2410C]' : 'border-[#DCE3EE]'
              }`}
            />
            {defaultsErrors.officeOtRateHoliday && (
              <p className="mt-1 text-[11px] text-[#C2410C]">
                {defaultsErrors.officeOtRateHoliday}
              </p>
            )}
          </div>

          {/* Late rules */}
          <div>
            <label
              htmlFor="def-late-grace"
              className="mb-1.5 block text-xs font-semibold text-[#0F172A]"
            >
              Số lần miễn phạt đi muộn (M) / tháng
            </label>
            <input
              id="def-late-grace"
              type="text"
              inputMode="numeric"
              value={defaultsForm.lateGraceCount}
              onChange={(e) => {
                setDefaultsForm((p) => ({ ...p, lateGraceCount: e.target.value }));
                setDefaultsErrors((prev) => ({ ...prev, lateGraceCount: '' }));
              }}
              className={`tabular-nums w-full rounded-lg border bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] ${
                defaultsErrors.lateGraceCount ? 'border-[#C2410C]' : 'border-[#DCE3EE]'
              }`}
            />
            {defaultsErrors.lateGraceCount && (
              <p className="mt-1 text-[11px] text-[#C2410C]">{defaultsErrors.lateGraceCount}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="def-late-fine"
              className="mb-1.5 block text-xs font-semibold text-[#0F172A]"
            >
              Tiền phạt mỗi lần đi muộn
            </label>
            <MoneyInput
              id="def-late-fine"
              value={defaultsForm.lateFinePerTime}
              onChange={(val) =>
                setDefaultsForm((p) => ({ ...p, lateFinePerTime: Math.max(0, val) }))
              }
            />
            <p className="mt-1 text-[11px] text-[#526075]">Để 0 ₫ nếu chỉ thống kê, không tự trừ.</p>
          </div>

          <div>
            <label
              htmlFor="def-max-backups"
              className="mb-1.5 block text-xs font-semibold text-[#0F172A]"
            >
              Giới hạn số bản sao lưu lưu giữ
            </label>
            <input
              id="def-max-backups"
              type="text"
              inputMode="numeric"
              value={defaultsForm.maxBackups}
              onChange={(e) => {
                setDefaultsForm((p) => ({ ...p, maxBackups: e.target.value }));
                setDefaultsErrors((prev) => ({ ...prev, maxBackups: '' }));
              }}
              className={`tabular-nums w-full rounded-lg border bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#1B365D] ${
                defaultsErrors.maxBackups ? 'border-[#C2410C]' : 'border-[#DCE3EE]'
              }`}
            />
            {defaultsErrors.maxBackups ? (
              <p className="mt-1 text-[11px] text-[#C2410C]">{defaultsErrors.maxBackups}</p>
            ) : (
              <p className="mt-1 text-[11px] text-[#526075]">Mặc định 30 bản (1–365).</p>
            )}
          </div>

          {/* Cap office rate ratio toggle */}
          <div className="md:col-span-2 lg:col-span-3">
            <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] px-4 py-3">
              <div>
                <div className="text-xs font-semibold text-[#0F172A]">
                  Giới hạn trần tỷ lệ lương công văn phòng (≤ 100%)
                </div>
                <p className="mt-0.5 text-[11px] text-[#526075]">
                  Khi bật, tỷ lệ công hưởng lương / công chuẩn không vượt quá 1,0 (giờ làm thêm sẽ tính riêng ở mục OT).
                </p>
              </div>
              <input
                type="checkbox"
                checked={defaultsForm.capOfficeRateRatio}
                onChange={(e) =>
                  setDefaultsForm((p) => ({ ...p, capOfficeRateRatio: e.target.checked }))
                }
                className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[#1B365D]"
              />
            </label>
          </div>
        </div>
      </section>

      {/* ==================== 3. BACKUP & RESTORE ==================== */}
      <section className="rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3EE] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EBF2FA] text-[#1B365D]">
              <DatabaseBackup className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                Sao lưu &amp; Khôi phục dữ liệu
              </h2>
              <p className="mt-0.5 text-xs text-[#526075]">
                Dữ liệu được sao lưu bằng SQLite nguyên tử (<code className="rounded bg-[#F1F5F9] px-1">VACUUM INTO</code>) an toàn tuyệt đối khi đang mở app.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isBackupAvailable ? (
              <StatusBadge label="Thư mục sẵn sàng" tone="success" />
            ) : hasBackupDir ? (
              <StatusBadge label="Không truy cập được" tone="danger" />
            ) : (
              <StatusBadge label="Chưa thiết lập" tone="warning" />
            )}
            <button
              type="button"
              disabled={refreshingBackup}
              onClick={() => void refreshBackupStatus()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F5F7FA] disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-[#1B365D] ${refreshingBackup ? 'animate-spin' : ''}`}
              />
              Kiểm tra lại
            </button>
          </div>
        </div>

        <div className="space-y-5 p-5">
          {/* Health warning */}
          {hasBackupDir && !isBackupAvailable && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E85D1A]/35 bg-[#FFF1E8] p-4 text-xs text-[#9A3412]"
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E85D1A]" />
                <div className="min-w-0">
                  <div className="font-semibold text-[#C2410C]">
                    Thư mục sao lưu hiện không tồn tại hoặc không có quyền ghi!
                  </div>
                  <p className="mt-0.5 text-[#9A3412]/90">
                    {backupStatus?.errorMessage ??
                      'Vui lòng kiểm tra ổ đĩa/USB hoặc chọn một thư mục sao lưu khác.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={selectingDir}
                onClick={() => void handleSelectBackupDir()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#E85D1A] px-3 py-2 text-xs font-semibold text-white hover:bg-[#CF4F13]"
              >
                <FolderCog className="h-3.5 w-3.5" />
                Chọn lại thư mục
              </button>
            </div>
          )}

          {/* Paths */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
                <Database className="h-4 w-4 text-[#1B365D]" />
                File cơ sở dữ liệu chính (Live DB)
              </div>
              <div className="mt-2 break-all rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 font-mono text-[11px] text-[#0F172A]">
                {backupStatus?.dbPath ?? 'Đang tải...'}
              </div>
              <p className="mt-2 text-[11px] text-[#526075]">
                Lần sao lưu gần nhất:{' '}
                <strong className="tabular-nums text-[#1B365D]">
                  {formatDateTimeVi(backupStatus?.lastBackupAt)}
                </strong>
                {backupStatus?.isDirty && (
                  <span className="ml-2 rounded-full bg-[#FEF6E6] px-2 py-0.5 text-[10px] font-medium text-[#B45309]">
                    Có thay đổi chưa sao lưu
                  </span>
                )}
              </p>
            </div>

            <div className="rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
                  <FolderCog className="h-4 w-4 text-[#1B365D]" />
                  Thư mục sao lưu tự chọn
                </span>
                {isBackupAvailable && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2B548E]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Có thể ghi
                  </span>
                )}
              </div>
              <div
                className={`mt-2 break-all rounded-lg border px-3 py-2 font-mono text-[11px] ${
                  hasBackupDir && !isBackupAvailable
                    ? 'border-[#E85D1A]/40 bg-[#FFF1E8] text-[#C2410C]'
                    : 'border-[#DCE3EE] bg-white text-[#1B365D]'
                }`}
              >
                {backupStatus?.backupDir ?? 'Chưa thiết lập thư mục sao lưu'}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={selectingDir}
                  onClick={() => void handleSelectBackupDir()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E] disabled:opacity-60"
                >
                  <FolderCog className="h-3.5 w-3.5" />
                  {selectingDir ? 'Đang mở...' : 'Chọn / Đổi thư mục sao lưu'}
                </button>
                <button
                  type="button"
                  disabled={!hasBackupDir}
                  onClick={() => void handleOpenBackupDir()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-[#526075]" />
                  Mở thư mục sao lưu
                </button>
              </div>
            </div>
          </div>

          {/* Auto backup toggle + primary actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE3EE] bg-white px-4 py-3">
            <label className="flex cursor-pointer items-center gap-3 text-xs text-[#0F172A]">
              <input
                type="checkbox"
                checked={settings.autoBackupOnClose}
                disabled={togglingAutoBackup}
                onChange={(e) => void handleToggleAutoBackup(e.target.checked)}
                className="h-4 w-4 cursor-pointer accent-[#1B365D]"
              />
              <div>
                <div className="font-semibold">
                  Tự động sao lưu khi đóng ứng dụng có thay đổi dữ liệu
                </div>
                <div className="text-[11px] text-[#526075]">
                  Tự động xoay vòng giữ lại {settings.maxBackups} bản sao lưu mới nhất.
                </div>
              </div>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={backingUp || !isBackupAvailable}
                onClick={() => void handleBackupNow()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {backingUp ? 'Đang sao lưu...' : 'Sao lưu ngay'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmAction({ kind: 'restore_pick' })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E85D1A]/40 bg-[#FFF1E8] px-3.5 py-2 text-xs font-semibold text-[#C2410C] transition-colors hover:bg-[#FFE4D4]"
              >
                <HardDriveDownload className="h-3.5 w-3.5" />
                Chọn file .db từ nơi khác để khôi phục
              </button>
            </div>
          </div>

          {/* Backup History */}
          <div>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                <History className="h-4 w-4 text-[#1B365D]" />
                Lịch sử bản sao lưu ({backupFiles.length})
              </div>
            </div>

            {backupFiles.length === 0 ? (
              <EmptyState
                icon={<DatabaseBackup className="h-5 w-5" />}
                title="Chưa có bản sao lưu nào"
                description={
                  isBackupAvailable
                    ? 'Nhấn "Sao lưu ngay" để tạo bản sao lưu đầu tiên.'
                    : 'Hãy chọn một thư mục sao lưu hợp lệ để bắt đầu lưu trữ dự phòng.'
                }
              />
            ) : (
              <div className="max-h-[280px] overflow-auto rounded-xl border border-[#DCE3EE]">
                <table className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#1B365D] text-white">
                    <tr>
                      <th className="px-3.5 py-2.5 text-left font-semibold">Tên file sao lưu</th>
                      <th className="px-3.5 py-2.5 text-left font-semibold">Thời gian tạo</th>
                      <th className="px-3.5 py-2.5 text-right font-semibold">Dung lượng</th>
                      <th className="w-32 px-3.5 py-2.5 text-center font-semibold">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3EF] bg-white">
                    {backupFiles.map((file, idx) => (
                      <tr key={file.filePath} className="hover:bg-[#F5F7FA]">
                        <td className="px-3.5 py-2 font-mono text-[11px] font-medium text-[#0F172A]">
                          {file.fileName}
                          {idx === 0 && (
                            <StatusBadge label="Mới nhất" tone="success" className="ml-2" />
                          )}
                        </td>
                        <td className="tabular-nums px-3.5 py-2 text-[#526075]">
                          {formatDateTimeVi(file.createdAt)}
                        </td>
                        <td className="tabular-nums px-3.5 py-2 text-right font-medium text-[#0F172A]">
                          {formatFileSize(file.sizeBytes)}
                        </td>
                        <td className="px-3.5 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ kind: 'restore_file', file })}
                            className="inline-flex items-center gap-1 rounded-md border border-[#DCE3EE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#C2410C] transition-colors hover:border-[#E85D1A]/40 hover:bg-[#FFF1E8]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Khôi phục
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ==================== 4. DEMO DATA ==================== */}
      <section className="rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3EE] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF6E6] text-[#B45309]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">Dữ liệu dùng thử (Demo)</h2>
              <p className="mt-0.5 text-xs text-[#526075]">
                Nạp bộ dữ liệu mẫu để trải nghiệm chấm công, phép năm, đối chiếu công và xuất phiếu lương trước khi nhập liệu thật.
              </p>
            </div>
          </div>
          <StatusBadge
            label={settings.demoDataLoaded ? 'Đang có dữ liệu mẫu' : 'Chưa nạp mẫu'}
            tone={settings.demoDataLoaded ? 'warning' : 'neutral'}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 p-5">
          <p className="max-w-2xl text-xs leading-relaxed text-[#526075]">
            Bộ dữ liệu mẫu gồm nhân viên văn phòng, 2 dự án nhà máy, công nhân cung ứng, bảng công, đơn nghỉ phép và đối chiếu công (được đánh dấu rõ <strong className="text-[#0F172A]">[MẪU]</strong>). Khi bắt đầu sử dụng thật, nhấn{' '}
            <strong className="text-[#C2410C]">Xóa sạch dữ liệu mẫu</strong> — thông tin công ty, tham số cài đặt và thư mục sao lưu vẫn được giữ nguyên.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmAction({ kind: 'load_demo' })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B365D]/30 bg-white px-4 py-2 text-xs font-semibold text-[#1B365D] transition-colors hover:bg-[#EBF2FA]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Nạp dữ liệu mẫu dùng thử
            </button>
            <button
              type="button"
              onClick={() => setConfirmAction({ kind: 'clear_demo' })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#A6360A]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Xóa sạch dữ liệu mẫu
            </button>
          </div>
        </div>
      </section>

      {/* ==================== CONFIRM DIALOG ==================== */}
      <ConfirmDialog
        open={confirmAction !== null}
        loading={runningConfirm}
        tone={
          confirmAction?.kind === 'clear_demo'
            ? 'danger'
            : confirmAction?.kind === 'restore_file' || confirmAction?.kind === 'restore_pick'
              ? 'warning'
              : 'primary'
        }
        title={
          confirmAction?.kind === 'restore_file'
            ? 'Xác nhận khôi phục dữ liệu'
            : confirmAction?.kind === 'restore_pick'
              ? 'Khôi phục từ file .db khác'
              : confirmAction?.kind === 'load_demo'
                ? 'Nạp dữ liệu mẫu dùng thử'
                : 'Xóa sạch toàn bộ dữ liệu nghiệp vụ'
        }
        confirmLabel={
          confirmAction?.kind === 'clear_demo'
            ? 'Xóa sạch dữ liệu'
            : confirmAction?.kind === 'load_demo'
              ? 'Nạp dữ liệu mẫu'
              : confirmAction?.kind === 'restore_pick'
                ? 'Chọn file .db'
                : 'Khôi phục ngay'
        }
        message={
          confirmAction?.kind === 'restore_file' ? (
            <div className="space-y-2">
              <p>
                Bạn sắp khôi phục cơ sở dữ liệu từ bản sao lưu:
              </p>
              <div className="rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] px-3 py-2 font-mono text-xs text-[#1B365D]">
                {confirmAction.file.fileName}
              </div>
              <p className="text-xs text-[#526075]">
                Hệ thống sẽ kiểm tra tính toàn vẹn (<code className="font-mono">PRAGMA integrity_check</code>) và tự động tạo một bản sao lưu an toàn của dữ liệu hiện tại trước khi thay thế.
              </p>
            </div>
          ) : confirmAction?.kind === 'restore_pick' ? (
            <p>
              Hệ thống sẽ mở hộp thoại để bạn chọn file sao lưu SQLite (<strong>.db</strong>). Trước khi thay thế dữ liệu hiện tại, hệ thống sẽ kiểm tra tính toàn vẹn (<code className="font-mono">PRAGMA integrity_check</code>) và tự tạo bản sao lưu an toàn dự phòng.
            </p>
          ) : confirmAction?.kind === 'load_demo' ? (
            <p>
              Hệ thống sẽ thêm bộ dữ liệu minh họa (nhân sự văn phòng, dự án nhà máy, công nhân cung ứng, chấm công, phép năm, đối chiếu công và tạm ứng) vào kỳ hiện tại để bạn dùng thử.
            </p>
          ) : (
            <div className="space-y-2">
              <p className="font-medium text-[#C2410C]">
                Cảnh báo: Thao tác này sẽ xóa sạch TOÀN BỘ dữ liệu nghiệp vụ hiện có trong ứng dụng!
              </p>
              <p className="text-xs text-[#526075]">
                Bao gồm nhân sự văn phòng, dự án, công nhân, bảng công, đơn phép năm, đối chiếu công, tạm ứng và bảng lương. <strong>Thông tin công ty, tham số cài đặt và thư mục sao lưu vẫn được giữ nguyên.</strong> Nên sao lưu trước nếu bạn muốn giữ lại dữ liệu hiện tại.
              </p>
            </div>
          )
        }
        onConfirm={() => void handleConfirmAction()}
        onCancel={() => {
          if (!runningConfirm) setConfirmAction(null);
        }}
      />
    </div>
  );
}
