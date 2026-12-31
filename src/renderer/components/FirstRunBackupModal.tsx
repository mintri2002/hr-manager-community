import React from 'react';
import { FolderCheck, FolderSearch, ShieldCheck } from 'lucide-react';
import { Modal } from './ui';

export interface FirstRunBackupModalProps {
  open: boolean;
  suggestedDir: string;
  saving: boolean;
  onUseSuggested: () => Promise<void>;
  onChooseOther: () => Promise<void>;
}

export function FirstRunBackupModal({
  open,
  suggestedDir,
  saving,
  onUseSuggested,
  onChooseOther,
}: FirstRunBackupModalProps): React.ReactElement | null {
  return (
    <Modal
      open={open}
      onClose={() => undefined}
      closeOnBackdrop={false}
      hideCloseButton
      size="md"
      title="Thiết lập thư mục sao lưu dữ liệu"
      subtitle="Bước bảo vệ an toàn cho dữ liệu chấm công và bảng lương của HR Manager"
      footer={
        <>
          <button
            type="button"
            disabled={saving}
            onClick={() => void onChooseOther()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] disabled:opacity-60"
          >
            <FolderSearch className="h-4 w-4 text-[#1B365D]" />
            Chọn thư mục khác...
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void onUseSuggested()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#1B365D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2B548E] disabled:opacity-60"
          >
            <FolderCheck className="h-4 w-4" />
            {saving ? 'Đang thiết lập...' : 'Dùng thư mục gợi ý'}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm text-[#0F172A]">
        <div className="flex items-start gap-3 rounded-xl border border-[#2B548E]/20 bg-[#EBF2FA] p-3.5">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#1B365D]" />
          <div className="text-xs leading-relaxed text-[#0F172A]">
            Phần mềm hoạt động <strong>100% offline</strong>. Để không bao giờ mất dữ liệu bảng
            lương khi cài lại Windows hoặc hỏng ổ cứng, vui lòng chọn một thư mục sao lưu (ổ đĩa
            khác, USB, hoặc thư mục Google Drive / OneDrive trên máy).
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-[#526075]">
            Thư mục sao lưu được gợi ý tự động:
          </label>
          <div className="mt-1.5 break-all rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] px-3.5 py-2.5 font-mono text-xs font-medium text-[#1B365D]">
            {suggestedDir}
          </div>
        </div>

        <p className="text-xs text-[#526075]">
          Ứng dụng sẽ tự động sao lưu mỗi khi đóng phần mềm nếu có thay đổi dữ liệu và giữ tối đa{' '}
          <strong>30 bản sao lưu</strong> gần nhất. Bạn luôn có thể đổi thư mục này bất cứ lúc nào.
        </p>
      </div>
    </Modal>
  );
}
