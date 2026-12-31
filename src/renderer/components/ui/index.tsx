import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { formatVnd } from '../../lib/format';

/* ==================== MODAL ==================== */

export interface ModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  closeOnBackdrop?: boolean;
  hideCloseButton?: boolean;
}

const MODAL_SIZE_CLASS: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  size = 'md',
  closeOnBackdrop = true,
  hideCloseButton = false,
}: ModalProps): React.ReactElement | null {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hideCloseButton) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, hideCloseButton, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`flex max-h-[90vh] w-full flex-col overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-2xl ${MODAL_SIZE_CLASS[size]}`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#DCE3EE] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#0F172A]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-[#526075]">{subtitle}</p>}
          </div>
          {!hideCloseButton && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng hộp thoại"
              className="rounded-lg p-1 text-[#526075] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2.5 border-t border-[#DCE3EE] bg-[#F5F7FA] px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/* ==================== DRAWER ==================== */

export interface DrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  widthClass?: string;
}

export function Drawer({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  widthClass = 'max-w-xl',
}: DrawerProps): React.ReactElement | null {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        className={`flex h-full w-full flex-col border-l border-[#DCE3EE] bg-white shadow-2xl ${widthClass}`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#DCE3EE] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#0F172A]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-[#526075]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng ngăn trượt"
            className="rounded-lg p-1 text-[#526075] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2.5 border-t border-[#DCE3EE] bg-[#F5F7FA] px-5 py-3">
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
}

/* ==================== CONFIRM DIALOG ==================== */

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'warning';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  tone = 'primary',
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps): React.ReactElement | null {
  const btnClass =
    tone === 'danger'
      ? 'bg-[#C2410C] hover:bg-[#A6360A] text-white'
      : tone === 'warning'
        ? 'bg-[#E85D1A] hover:bg-[#CF4F13] text-white'
        : 'bg-[#1B365D] hover:bg-[#2B548E] text-white';

  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      size="sm"
      footer={
        <>
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] transition-colors hover:bg-[#F1F5F9] disabled:opacity-60"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-60 ${btnClass}`}
          >
            {loading ? 'Đang xử lý...' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="text-sm leading-relaxed text-[#0F172A]">{message}</div>
    </Modal>
  );
}

/* ==================== TOAST ==================== */

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  warning: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      const id = Date.now() + Math.floor(Math.random() * 10000);
      setToasts((prev) => [...prev.slice(-4), { id, tone, message }]);
      window.setTimeout(() => dismiss(id), tone === 'error' ? 5000 : 3500);
    },
    [dismiss],
  );

  const value: ToastContextValue = {
    showToast,
    success: useCallback((msg: string) => showToast(msg, 'success'), [showToast]),
    error: useCallback((msg: string) => showToast(msg, 'error'), [showToast]),
    warning: useCallback((msg: string) => showToast(msg, 'warning'), [showToast]),
    info: useCallback((msg: string) => showToast(msg, 'info'), [showToast]),
  };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-full max-w-sm flex-col gap-2">
        {toasts.map((t) => {
          const styles =
            t.tone === 'success'
              ? 'border-[#2B548E]/30 bg-[#EBF2FA] text-[#0F172A]'
              : t.tone === 'error'
                ? 'border-[#C2410C]/30 bg-[#FFF1E8] text-[#9A3412]'
                : t.tone === 'warning'
                  ? 'border-[#B45309]/30 bg-[#FEF6E6] text-[#92400E]'
                  : 'border-[#DCE3EE] bg-white text-[#0F172A]';
          const Icon =
            t.tone === 'success'
              ? CheckCircle2
              : t.tone === 'error' || t.tone === 'warning'
                ? AlertCircle
                : Info;
          const iconColor =
            t.tone === 'success'
              ? 'text-[#2B548E]'
              : t.tone === 'error'
                ? 'text-[#C2410C]'
                : t.tone === 'warning'
                  ? 'text-[#B45309]'
                  : 'text-[#1B365D]';

          return (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm shadow-lg ${styles}`}
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} />
              <span className="flex-1 leading-snug">{t.message}</span>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
                aria-label="Đóng thông báo"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast phải được sử dụng bên trong ToastProvider.');
  }
  return ctx;
}

/* ==================== MONEY INPUT ==================== */

export interface MoneyInputProps {
  value: number;
  onChange: (value: number) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  allowNegative?: boolean;
  showSuffix?: boolean;
  id?: string;
}

export function MoneyInput({
  value,
  onChange,
  placeholder = '0',
  disabled = false,
  className = '',
  allowNegative = false,
  showSuffix = true,
  id,
}: MoneyInputProps): React.ReactElement {
  const [text, setText] = useState<string>(() =>
    value === 0 ? '' : formatVnd(value, false),
  );
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(value === 0 ? '' : formatVnd(value, false));
    }
  }, [value, focused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const isNeg = allowNegative && raw.trim().startsWith('-');
    const digits = raw.replace(/\D/g, '');
    if (!digits) {
      setText(isNeg ? '-' : '');
      onChange(0);
      return;
    }
    const parsed = (isNeg ? -1 : 1) * Number.parseInt(digits, 10);
    if (Number.isSafeInteger(parsed)) {
      setText(formatVnd(parsed, false));
      onChange(parsed);
    }
  };

  return (
    <div className="relative flex items-center">
      <input
        id={id}
        type="text"
        inputMode="numeric"
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setText(value === 0 ? '' : formatVnd(value, false));
        }}
        onChange={handleChange}
        className={`tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-sm text-[#0F172A] outline-none transition-colors focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15 disabled:bg-[#F1F5F9] disabled:text-[#64748B] ${showSuffix ? 'pr-8' : ''} ${className}`}
      />
      {showSuffix && (
        <span className="pointer-events-none absolute right-2.5 text-xs font-medium text-[#526075]">
          ₫
        </span>
      )}
    </div>
  );
}

/* ==================== STATUS BADGE ==================== */

export type BadgeTone = 'success' | 'danger' | 'warning' | 'neutral' | 'brand';

export interface StatusBadgeProps {
  label: string;
  tone?: BadgeTone;
  className?: string;
}

const BADGE_CLASSES: Record<BadgeTone, string> = {
  success: 'bg-[#EBF2FA] text-[#2B548E] border-[#2B548E]/20',
  danger: 'bg-[#FFF1E8] text-[#C2410C] border-[#C2410C]/20',
  warning: 'bg-[#FEF6E6] text-[#B45309] border-[#B45309]/25',
  neutral: 'bg-[#F1F5F9] text-[#64748B] border-[#CBD5E1]/60',
  brand: 'bg-[#1B365D]/10 text-[#1B365D] border-[#1B365D]/20',
};

export function StatusBadge({
  label,
  tone = 'neutral',
  className = '',
}: StatusBadgeProps): React.ReactElement {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${BADGE_CLASSES[tone]} ${className}`}
    >
      {label}
    </span>
  );
}

/* ==================== EMPTY STATE ==================== */

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: EmptyStateProps): React.ReactElement {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#C5D0E0] bg-white px-6 py-12 text-center">
      {icon && (
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#EBF2FA] text-[#1B365D]">
          {icon}
        </div>
      )}
      <h3 className="text-sm font-semibold text-[#0F172A]">{title}</h3>
      {description && <p className="mt-1 max-w-md text-xs text-[#526075]">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ==================== KPI CARD ==================== */

export interface KpiCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: React.ReactNode;
  accent?: 'green' | 'orange' | 'amber' | 'neutral';
  onClick?: () => void;
}

export function KpiCard({
  label,
  value,
  sublabel,
  icon,
  accent = 'green',
  onClick,
}: KpiCardProps): React.ReactElement {
  const iconBg =
    accent === 'orange'
      ? 'bg-[#FFF1E8] text-[#E85D1A]'
      : accent === 'amber'
        ? 'bg-[#FEF6E6] text-[#B45309]'
        : accent === 'neutral'
          ? 'bg-[#F1F5F9] text-[#526075]'
          : 'bg-[#EBF2FA] text-[#1B365D]';

  const Wrapper = onClick ? 'button' : 'div';

  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`flex w-full items-start justify-between gap-3 rounded-xl border border-[#DCE3EE] bg-white p-4 text-left shadow-[0_1px_2px_rgba(8,48,24,0.04)] transition-all ${onClick ? 'hover:border-[#2B548E]/45 hover:shadow-md' : ''}`}
    >
      <div className="min-w-0">
        <p className="text-xs font-medium text-[#526075]">{label}</p>
        <p className="tabular-nums mt-1.5 text-xl font-bold tracking-tight text-[#0F172A]">
          {value}
        </p>
        {sublabel && <p className="mt-1 text-xs text-[#526075]">{sublabel}</p>}
      </div>
      {icon && (
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconBg}`}>
          {icon}
        </div>
      )}
    </Wrapper>
  );
}
