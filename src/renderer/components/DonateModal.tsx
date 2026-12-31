import React from 'react';
import { Copy, Heart } from 'lucide-react';
import donateQrSvg from '../assets/donate-qr.svg';
import { Modal, useToast } from './ui';

export interface DonateModalProps {
  open: boolean;
  onClose: () => void;
}

const BANK_NAME = 'Techcombank';
const ACCOUNT_NUMBER = '5566778110';
const ACCOUNT_HOLDER = 'PHẠM MINH TRÍ';
const TRANSFER_NOTE = 'Ung ho HR Manager Community';

export function DonateModal({ open, onClose }: DonateModalProps): React.ReactElement {
  const toast = useToast();

  const handleCopy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`Đã sao chép ${label}: ${value}`);
    } catch {
      // Fallback for restricted clipboard contexts
      const input = document.createElement('input');
      input.value = value;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      toast.success(`Đã sao chép ${label}: ${value}`);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ủng hộ tác giả — Donate"
      subtitle="HR Manager Community · Miễn phí & 100% offline"
      size="sm"
    >
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="text-xs leading-relaxed text-[#526075]">
          Phần mềm hoàn toàn miễn phí để hỗ trợ cộng đồng nhân sự làm việc nhẹ nhàng hơn. Nếu ứng
          dụng hữu ích với bạn, bạn có thể mời tác giả một ly cà phê qua mã QR bên dưới nhé!
        </p>

        <div className="w-full max-w-[270px] overflow-hidden rounded-xl border border-[#DCE3EE] bg-white p-2 shadow-sm">
          <img
            src={donateQrSvg}
            alt="Mã VietQR Techcombank 5566778110 - Phạm Minh Trí"
            className="h-auto w-full rounded-lg object-contain"
          />
          <div className="mt-1 text-[10px] font-medium tracking-wide text-[#526075] uppercase">
            Quét bằng app ngân hàng · VietQR Napas 247
          </div>
        </div>

        <div className="w-full space-y-2 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA] p-3.5 text-left text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#526075]">Ngân hàng</span>
            <span className="font-semibold text-[#1B365D]">{BANK_NAME}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#526075]">Chủ tài khoản</span>
            <span className="font-semibold text-[#0F172A]">{ACCOUNT_HOLDER}</span>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-[#DCE3EE] pt-2">
            <div>
              <div className="text-[11px] text-[#526075]">Số tài khoản</div>
              <div className="tabular-nums text-sm font-bold tracking-wide text-[#1B365D]">
                {ACCOUNT_NUMBER}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy(ACCOUNT_NUMBER, 'số tài khoản')}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1B365D] transition-colors hover:border-[#1B365D]/40 hover:bg-[#EBF2FA]"
            >
              <Copy className="h-3.5 w-3.5" />
              Sao chép
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-[#DCE3EE] pt-2">
            <div className="min-w-0">
              <div className="text-[11px] text-[#526075]">Nội dung gợi ý</div>
              <div className="truncate font-medium text-[#0F172A]">{TRANSFER_NOTE}</div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy(TRANSFER_NOTE, 'nội dung chuyển khoản')}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1B365D] transition-colors hover:border-[#1B365D]/40 hover:bg-[#EBF2FA]"
            >
              <Copy className="h-3.5 w-3.5" />
              Sao chép
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] italic text-[#526075]">
          <Heart className="h-3.5 w-3.5 fill-[#E85D1A] text-[#E85D1A]" />
          <span>Cảm ơn bạn rất nhiều · Made by Torisu</span>
        </div>
      </div>
    </Modal>
  );
}
