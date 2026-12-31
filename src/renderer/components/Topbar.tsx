import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  DatabaseBackup,
  FolderCog,
  FolderOpen,
  Lock,
  LockOpen,
  Save,
} from 'lucide-react';
import type { BackupStatus, PeriodStatus } from '../../shared/types';
import { formatDateTimeVi, formatMonthVi, shiftMonthKey } from '../lib/format';

export interface TopbarProps {
  title: string;
  month: string;
  onChangeMonth: (nextMonth: string) => void;
  officePeriodStatus: PeriodStatus;
  backupStatus: BackupStatus | null;
  backingUp: boolean;
  onBackupNow: () => Promise<void>;
  onSelectBackupDir: () => Promise<void>;
  onOpenBackupDir: () => Promise<void>;
}

export function Topbar({
  title,
  month,
  onChangeMonth,
  officePeriodStatus,
  backupStatus,
  backingUp,
  onBackupNow,
  onSelectBackupDir,
  onOpenBackupDir,
}: TopbarProps): React.ReactElement {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [popoverOpen]);

  const hasBackupIssue = Boolean(
    backupStatus && (!backupStatus.backupDir || !backupStatus.isBackupDirAvailable),
  );

  return (
    <header className="flex h-15 shrink-0 items-center justify-between gap-4 border-b border-[#DCE3EE] bg-white px-5">
      {/* Left: Title */}
      <div className="min-w-0">
        <h1 className="truncate text-lg font-bold tracking-tight text-[#0F172A]">{title}</h1>
      </div>

      {/* Right: Period selector, lock badge, quick backup */}
      <div className="flex items-center gap-3">
        {/* Global Month Picker */}
        <div className="flex items-center rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] p-0.5">
          <button
            type="button"
            onClick={() => onChangeMonth(shiftMonthKey(month, -1))}
            aria-label="Tháng trước"
            className="rounded-md p-1.5 text-[#526075] transition-colors hover:bg-white hover:text-[#0F172A]"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <label className="relative flex cursor-pointer items-center gap-1.5 px-2.5 text-sm font-semibold text-[#1B365D]">
            <Calendar className="h-3.5 w-3.5 text-[#2B548E]" />
            <span className="tabular-nums whitespace-nowrap">Tháng {formatMonthVi(month)}</span>
            <input
              type="month"
              value={month}
              onChange={(e) => {
                if (/^\d{4}-\d{2}$/.test(e.target.value)) {
                  onChangeMonth(e.target.value);
                }
              }}
              aria-label="Chọn kỳ lương"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </label>
          <button
            type="button"
            onClick={() => onChangeMonth(shiftMonthKey(month, 1))}
            aria-label="Tháng sau"
            className="rounded-md p-1.5 text-[#526075] transition-colors hover:bg-white hover:text-[#0F172A]"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* Period Lock Badge */}
        {officePeriodStatus === 'locked' ? (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#B45309]/25 bg-[#FEF6E6] px-2.5 py-1 text-xs font-medium text-[#B45309]">
            <Lock className="h-3 w-3" />
            Kỳ VP: Đã chốt
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#2B548E]/20 bg-[#EBF2FA] px-2.5 py-1 text-xs font-medium text-[#2B548E]">
            <LockOpen className="h-3 w-3" />
            Kỳ VP: Đang mở
          </span>
        )}

        {/* Quick Backup Popover */}
        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            onClick={() => setPopoverOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              hasBackupIssue
                ? 'border-[#E85D1A]/40 bg-[#FFF1E8] text-[#C2410C] hover:bg-[#FFE4D4]'
                : 'border-[#DCE3EE] bg-white text-[#0F172A] hover:border-[#1B365D]/40 hover:bg-[#F5F7FA]'
            }`}
          >
            {hasBackupIssue ? (
              <AlertTriangle className="h-3.5 w-3.5 text-[#E85D1A]" />
            ) : (
              <DatabaseBackup className="h-3.5 w-3.5 text-[#1B365D]" />
            )}
            <span>Sao lưu nhanh</span>
          </button>

          {popoverOpen && (
            <div className="absolute right-0 z-40 mt-2 w-80 overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-xl">
              <div className="border-b border-[#DCE3EE] bg-[#F5F7FA] px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#0F172A]">Sao lưu dữ liệu cục bộ</span>
                  {backupStatus?.isDirty && (
                    <span className="rounded-full bg-[#FEF6E6] px-2 py-0.5 text-[10px] font-medium text-[#B45309]">
                      Có thay đổi chưa lưu
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-[#526075]">
                  Lần gần nhất:{' '}
                  <span className="tabular-nums font-medium text-[#0F172A]">
                    {formatDateTimeVi(backupStatus?.lastBackupAt)}
                  </span>
                </p>
              </div>

              <div className="space-y-3 p-4">
                <div>
                  <div className="text-[11px] font-medium text-[#526075]">Thư mục sao lưu hiện tại</div>
                  <div
                    className={`mt-1 break-all rounded-lg border px-2.5 py-2 text-[11px] ${
                      hasBackupIssue
                        ? 'border-[#E85D1A]/35 bg-[#FFF1E8] text-[#C2410C]'
                        : 'border-[#DCE3EE] bg-[#F5F7FA] text-[#0F172A]'
                    }`}
                  >
                    {backupStatus?.backupDir ?? 'Chưa thiết lập thư mục sao lưu'}
                  </div>
                  {backupStatus?.errorMessage && (
                    <p className="mt-1 text-[11px] text-[#C2410C]">{backupStatus.errorMessage}</p>
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={backingUp || !backupStatus?.isBackupDirAvailable}
                    onClick={async () => {
                      await onBackupNow();
                    }}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1B365D] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {backingUp ? 'Đang sao lưu...' : 'Sao lưu ngay'}
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        setPopoverOpen(false);
                        await onSelectBackupDir();
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F5F7FA]"
                    >
                      <FolderCog className="h-3.5 w-3.5 text-[#1B365D]" />
                      Đổi thư mục
                    </button>
                    <button
                      type="button"
                      disabled={!backupStatus?.backupDir}
                      onClick={async () => {
                        setPopoverOpen(false);
                        await onOpenBackupDir();
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F5F7FA] disabled:opacity-50"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-[#526075]" />
                      Mở thư mục
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
