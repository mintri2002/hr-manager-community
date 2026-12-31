import React from 'react';
import { AlertTriangle, FolderCog } from 'lucide-react';

export interface MissingBackupBannerProps {
  backupDir: string;
  errorMessage: string | null;
  onReselect: () => Promise<void>;
}

export function MissingBackupBanner({
  backupDir,
  errorMessage,
  onReselect,
}: MissingBackupBannerProps): React.ReactElement {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E85D1A]/30 bg-[#FFF1E8] px-5 py-2.5 text-xs text-[#9A3412]"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E85D1A]" />
        <div className="min-w-0 leading-relaxed">
          <span className="font-semibold text-[#C2410C]">
            Không thể truy cập thư mục sao lưu:
          </span>{' '}
          <span className="break-all font-mono text-[11px]">{backupDir}</span>
          {errorMessage && (
            <span className="ml-1.5 text-[#9A3412]/85">({errorMessage})</span>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={() => void onReselect()}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#E85D1A] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#CF4F13]"
      >
        <FolderCog className="h-3.5 w-3.5" />
        Chọn lại thư mục sao lưu
      </button>
    </div>
  );
}
