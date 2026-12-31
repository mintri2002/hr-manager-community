import React, { useState } from 'react';
import appMark from '../assets/app-mark.png';
import { DonateModal } from './DonateModal';
import {
  Building2,
  CalendarCheck2,
  CalendarDays,
  Factory,
  FileSpreadsheet,
  GitCompareArrows,
  Heart,
  LayoutDashboard,
  Settings,
  Users,
  Wallet,
  Banknote,
  HardHat,
  Clock,
} from 'lucide-react';

export type ScreenId =
  | 'dashboard'
  | 'office-employees'
  | 'office-attendance'
  | 'annual-leave'
  | 'office-payroll'
  | 'projects'
  | 'outsourced-workers'
  | 'project-attendance'
  | 'reconciliation'
  | 'salary-advances'
  | 'project-payroll'
  | 'payslips'
  | 'settings';

export interface NavItemConfig {
  id: ScreenId;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

export interface NavGroupConfig {
  title: string | null;
  items: NavItemConfig[];
}

export const NAV_GROUPS: NavGroupConfig[] = [
  {
    title: null,
    items: [
      {
        id: 'dashboard',
        label: 'Tổng quan',
        description: 'Bảng điều khiển chỉ số nhân sự, quỹ lương và cảnh báo cần xử lý',
        icon: LayoutDashboard,
      },
    ],
  },
  {
    title: 'KHỐI HÀNH CHÍNH / VĂN PHÒNG',
    items: [
      {
        id: 'office-employees',
        label: 'Nhân sự hành chính',
        description: 'Hồ sơ nhân viên, mức lương cơ bản, phụ cấp và cấu hình bảo hiểm',
        icon: Users,
      },
      {
        id: 'office-attendance',
        label: 'Chấm công hành chính',
        description: 'Bảng lưới chấm công 31 ngày, điền nhanh theo lịch và quản lý giờ OT',
        icon: CalendarCheck2,
      },
      {
        id: 'annual-leave',
        label: 'Phép năm',
        description: 'Quỹ phép năm và duyệt đơn nghỉ phép liên kết trực tiếp bảng công',
        icon: CalendarDays,
      },
      {
        id: 'office-payroll',
        label: 'KPI & Bảng lương',
        description: 'Tính thưởng KPI, khấu trừ bảo hiểm, tạm ứng và chốt kỳ lương văn phòng',
        icon: Wallet,
      },
    ],
  },
  {
    title: 'KHỐI CA KÍP / DỰ ÁN',
    items: [
      {
        id: 'projects',
        label: 'Bộ phận / Dự án & Đơn giá',
        description: 'Danh sách bộ phận / đối tác, đơn giá ca/giờ, OT và phụ cấp chuyên cần',
        icon: Factory,
      },
      {
        id: 'outsourced-workers',
        label: 'Nhân sự theo ca / dự án',
        description: 'Hồ sơ công nhân, mã thẻ / chấm công và lịch sử điều chuyển dự án',
        icon: HardHat,
      },
      {
        id: 'project-attendance',
        label: 'Chấm công ca kíp',
        description: 'Chấm công theo ngày (1–31) hoặc nhập tổng hợp kỳ theo từng dự án',
        icon: Clock,
      },
      {
        id: 'reconciliation',
        label: 'Đối chiếu bảng công',
        description: 'Import Excel nhà máy, so khớp chênh lệch và chốt số công tính lương',
        icon: GitCompareArrows,
      },
      {
        id: 'salary-advances',
        label: 'Tạm ứng lương',
        description: 'Theo dõi và nhập hàng loạt phiếu tạm ứng cho cả hai khối nhân sự',
        icon: Banknote,
      },
      {
        id: 'project-payroll',
        label: 'Bảng lương & Chi phí',
        description: 'Bảng lương công nhân theo dự án, chi phí phát sinh và lợi nhuận ước tính',
        icon: Building2,
      },
    ],
  },
  {
    title: 'HỆ THỐNG',
    items: [
      {
        id: 'payslips',
        label: 'Phiếu lương & Xuất báo cáo',
        description: 'Xuất phiếu lương PDF/Excel hàng loạt và các báo cáo tổng hợp định dạng chuyên nghiệp',
        icon: FileSpreadsheet,
      },
      {
        id: 'settings',
        label: 'Cài đặt & Sao lưu',
        description: 'Thông tin công ty, tham số tính lương, thư mục sao lưu và khôi phục dữ liệu',
        icon: Settings,
      },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItemConfig[] = NAV_GROUPS.flatMap((g) => g.items);

export interface SidebarProps {
  activeScreen: ScreenId;
  onSelectScreen: (screen: ScreenId) => void;
  companyName: string;
}

export function Sidebar({
  activeScreen,
  onSelectScreen,
  companyName,
}: SidebarProps): React.ReactElement {
  const [donateOpen, setDonateOpen] = useState(false);

  return (
    <aside className="flex h-full w-64 shrink-0 flex-col bg-[#0F1F3D] text-white select-none">
      {/* Brand Header */}
      <div className="flex items-center gap-3 border-b border-white/10 px-4 py-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white p-0.5 shadow-sm">
          <img
            src={appMark}
            alt="HR Manager Community Logo"
            className="h-full w-full object-contain"
          />
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-bold leading-tight tracking-tight text-white">
            HR Manager
          </div>
          <div className="truncate text-[11px] font-normal text-white/65" title={companyName}>
            {companyName && companyName !== 'Công ty của bạn' ? companyName : 'Bản Cộng đồng'}
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3">
        {NAV_GROUPS.map((group, groupIdx) => (
          <div key={group.title ?? 'root'} className={groupIdx > 0 ? 'mt-4' : ''}>
            {group.title && (
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-white/45 uppercase">
                {group.title}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeScreen === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectScreen(item.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                      isActive
                        ? 'bg-[#2B548E] font-semibold text-white shadow-sm'
                        : 'font-medium text-white/80 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-white' : 'text-white/65'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer: Offline indicator + Donate/Ủng hộ + Made by Torisu */}
      <div className="border-t border-white/10 px-4 py-3 space-y-2">
        <div className="flex items-center gap-2 text-[11px] text-white/65">
          <span className="h-2 w-2 rounded-full bg-[#38BDF8]" />
          <span>Hoạt động 100% offline</span>
        </div>
        <div className="border-t border-white/10 pt-2 flex flex-col items-start gap-0.5">
          <button
            type="button"
            onClick={() => setDonateOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 -ml-1.5 text-[11px] font-semibold text-[#FBBF24] transition-colors hover:bg-white/10 hover:text-[#FDE68A]"
          >
            <Heart className="h-3 w-3 fill-current" />
            <span>Donate / Ủng hộ</span>
          </button>
          <span className="text-[10.5px] italic tracking-wide text-white/55">
            Made by Torisu
          </span>
        </div>
      </div>

      <DonateModal open={donateOpen} onClose={() => setDonateOpen(false)} />
    </aside>
  );
}
