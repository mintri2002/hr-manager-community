import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Building2,
  CalendarClock,
  CheckCircle2,
  DatabaseBackup,
  GitCompareArrows,
  HardHat,
  RefreshCw,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DashboardSummary } from '../../shared/types';
import type { ScreenId } from '../components/Sidebar';
import { EmptyState, KpiCard, StatusBadge, useToast } from '../components/ui';
import {
  formatDateTimeVi,
  formatDateVi,
  formatMonthVi,
  formatNumberVi,
  formatVnd,
  getErrorMessage,
} from '../lib/format';

export interface DashboardPageProps {
  month: string;
  onNavigate: (screen: ScreenId) => void;
  lastBackupAt: string | null;
}

function formatCompactVndAxis(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(1).replace('.', ',')} tỷ`;
  }
  if (abs >= 1_000_000) {
    return `${Math.round(value / 1_000_000)} tr`;
  }
  if (abs >= 1_000) {
    return `${Math.round(value / 1_000)}k`;
  }
  return String(value);
}

interface ChartDatum {
  name: string;
  fullName: string;
  code: string;
  workerCount: number;
  workerGross: number;
  extraCosts: number;
  totalCost: number;
}

function ProjectCostTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: ChartDatum }>;
}): React.ReactElement | null {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  return (
    <div className="rounded-xl border border-[#DCE3EE] bg-white p-3 text-xs shadow-lg">
      <div className="font-semibold text-[#0F172A]">{item.fullName}</div>
      <div className="mt-0.5 text-[11px] text-[#526075]">
        Mã: {item.code} · {item.workerCount} lao động
      </div>
      <div className="mt-2 space-y-1 border-t border-[#DCE3EE] pt-2">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-[#526075]">
            <span className="h-2 w-2 rounded-sm bg-[#1B365D]" />
            Lương công nhân (Gross)
          </span>
          <span className="tabular-nums font-medium text-[#0F172A]">
            {formatVnd(item.workerGross)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-[#526075]">
            <span className="h-2 w-2 rounded-sm bg-[#F4A11A]" />
            Chi phí phát sinh
          </span>
          <span className="tabular-nums font-medium text-[#0F172A]">
            {formatVnd(item.extraCosts)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-[#DCE3EE] pt-1 font-semibold text-[#1B365D]">
          <span>Tổng chi phí dự án</span>
          <span className="tabular-nums">{formatVnd(item.totalCost)}</span>
        </div>
      </div>
    </div>
  );
}

export function DashboardPage({
  month,
  onNavigate,
  lastBackupAt,
}: DashboardPageProps): React.ReactElement {
  const toast = useToast();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadSummary = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const data = await window.hrApi.getDashboardSummary(month);
        setSummary(data);
      } catch (err) {
        toast.error(`Không thể tải dữ liệu tổng quan: ${getErrorMessage(err)}`);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [month, toast],
  );

  useEffect(() => {
    void loadSummary(false);
  }, [loadSummary]);

  const chartData: ChartDatum[] = (summary?.projectCosts ?? []).map((p) => ({
    name: p.projectCode || p.projectName,
    fullName: p.projectName,
    code: p.projectCode,
    workerCount: p.workerCount,
    workerGross: p.totalWorkerGross,
    extraCosts: p.totalExtraCosts,
    totalCost: p.totalProjectCost,
  }));

  const effectiveLastBackup = summary?.lastBackupAt ?? lastBackupAt;
  const pendingCount = summary?.pendingLeaveRequests ?? 0;
  const mismatchCount = summary?.mismatchedReconciliations ?? 0;

  if (loading && !summary) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="flex items-center gap-2 text-sm text-[#526075]">
          <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
          Đang tổng hợp số liệu kỳ Tháng {formatMonthVi(month)}...
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1600px] space-y-5">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#0F172A]">
            Tình hình nhân sự & quỹ lương — Kỳ Tháng {formatMonthVi(month)}
          </h2>
          <p className="mt-0.5 text-xs text-[#526075]">
            Số liệu cập nhật trực tiếp từ dữ liệu chấm công, phép năm, tạm ứng và đối chiếu công nội bộ.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSummary(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] transition-colors hover:border-[#1B365D]/40 hover:bg-[#F5F7FA] disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-[#1B365D] ${refreshing ? 'animate-spin' : ''}`} />
          Làm mới
        </button>
      </div>

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <KpiCard
          label="Quân số văn phòng đang làm"
          value={`${formatNumberVi(summary?.officeHeadcount ?? 0)} người`}
          sublabel="Nhân sự chính thức & thử việc"
          icon={<Users className="h-5 w-5" />}
          accent="green"
          onClick={() => onNavigate('office-employees')}
        />
        <KpiCard
          label="Quân số lao động cung ứng"
          value={`${formatNumberVi(summary?.outsourcedHeadcount ?? 0)} người`}
          sublabel="Đang phân công tại các dự án"
          icon={<HardHat className="h-5 w-5" />}
          accent="green"
          onClick={() => onNavigate('outsourced-workers')}
        />
        <KpiCard
          label="Tổng quỹ lương tạm tính (Gross)"
          value={formatVnd(summary?.totalPayrollEstimate ?? 0)}
          sublabel={`VP: ${formatVnd(summary?.officeGrossTotal ?? 0)} · DA: ${formatVnd(summary?.outsourcedGrossTotal ?? 0)}`}
          icon={<Wallet className="h-5 w-5" />}
          accent="green"
          onClick={() => onNavigate('office-payroll')}
        />
        <KpiCard
          label="Tổng tạm ứng trong kỳ"
          value={formatVnd(summary?.totalAdvances ?? 0)}
          sublabel="Tổng các phiếu tạm ứng đã chi"
          icon={<Banknote className="h-5 w-5" />}
          accent="neutral"
          onClick={() => onNavigate('salary-advances')}
        />
        <KpiCard
          label="Đơn phép năm chờ duyệt"
          value={`${formatNumberVi(pendingCount)} đơn`}
          sublabel={pendingCount > 0 ? 'Cần xem xét và phê duyệt' : 'Không có đơn tồn đọng'}
          icon={<CalendarClock className="h-5 w-5" />}
          accent={pendingCount > 0 ? 'amber' : 'neutral'}
          onClick={() => onNavigate('annual-leave')}
        />
        <KpiCard
          label="Dòng công đối tác đang lệch"
          value={`${formatNumberVi(mismatchCount)} dòng`}
          sublabel={mismatchCount > 0 ? 'Cần đối chiếu trước khi chốt lương' : 'Số liệu công đang khớp'}
          icon={<GitCompareArrows className="h-5 w-5" />}
          accent={mismatchCount > 0 ? 'orange' : 'neutral'}
          onClick={() => onNavigate('reconciliation')}
        />
      </div>

      {/* Chart + Actionable tasks */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* Cost by Project Chart */}
        <section className="flex flex-col rounded-xl border border-[#DCE3EE] bg-white p-5 shadow-[0_1px_2px_rgba(8,48,24,0.04)] xl:col-span-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A]">
                Cơ cấu chi phí nhân sự theo dự án
              </h3>
              <p className="mt-0.5 text-xs text-[#526075]">
                Gồm quỹ lương công nhân (Gross) và chi phí phát sinh trong kỳ Tháng {formatMonthVi(month)}
              </p>
            </div>
            {chartData.length > 0 && (
              <div className="flex items-center gap-3 text-[11px] text-[#526075]">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-[#1B365D]" />
                  Lương NLĐ
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-[#F4A11A]" />
                  Chi phí phát sinh
                </span>
              </div>
            )}
          </div>

          {chartData.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-6">
              <EmptyState
                icon={<Building2 className="h-5 w-5" />}
                title="Chưa có dữ liệu chi phí dự án trong kỳ này"
                description="Hãy tạo dự án và phân công lao động cung ứng để xem biểu đồ cơ cấu chi phí theo từng nhà máy."
                action={
                  <button
                    type="button"
                    onClick={() => onNavigate('projects')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2B548E]"
                  >
                    Thiết lập Bộ phận / Dự án & Đơn giá
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                }
              />
            </div>
          ) : (
            <div className="h-[310px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartData}
                  margin={{ top: 8, right: 12, left: 4, bottom: 16 }}
                  barCategoryGap="26%"
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#DCE3EE" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: '#526075', fontSize: 12 }}
                    axisLine={{ stroke: '#DCE3EE' }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={formatCompactVndAxis}
                    tick={{ fill: '#526075', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={64}
                  />
                  <Tooltip content={<ProjectCostTooltip />} cursor={{ fill: '#F5F7FA' }} />
                  <Bar
                    dataKey="workerGross"
                    name="Lương NLĐ"
                    stackId="cost"
                    fill="#1B365D"
                    radius={[0, 0, 4, 4]}
                    maxBarSize={56}
                  />
                  <Bar
                    dataKey="extraCosts"
                    name="Chi phí phát sinh"
                    stackId="cost"
                    fill="#F4A11A"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={56}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {chartData.length > 0 && (
            <div className="mt-4 overflow-x-auto border-t border-[#DCE3EE] pt-3">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[11px] font-semibold text-[#526075]">
                    <th className="py-1.5 pr-3">Dự án</th>
                    <th className="py-1.5 px-2 text-right">Nhân sự</th>
                    <th className="py-1.5 px-2 text-right">Lương NLĐ</th>
                    <th className="py-1.5 px-2 text-right">Chi phí PS</th>
                    <th className="py-1.5 pl-2 text-right">Tổng cộng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF3EF]">
                  {chartData.map((row) => (
                    <tr key={row.code} className="hover:bg-[#F5F7FA]">
                      <td className="py-1.5 pr-3 font-medium text-[#0F172A]">
                        <span className="text-[#1B365D]">{row.code}</span> — {row.fullName}
                      </td>
                      <td className="tabular-nums py-1.5 px-2 text-right text-[#526075]">
                        {row.workerCount}
                      </td>
                      <td className="tabular-nums py-1.5 px-2 text-right text-[#0F172A]">
                        {formatVnd(row.workerGross)}
                      </td>
                      <td className="tabular-nums py-1.5 px-2 text-right text-[#0F172A]">
                        {formatVnd(row.extraCosts)}
                      </td>
                      <td className="tabular-nums py-1.5 pl-2 text-right font-semibold text-[#1B365D]">
                        {formatVnd(row.totalCost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Actionable Task List */}
        <section className="flex flex-col rounded-xl border border-[#DCE3EE] bg-white p-5 shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#0F172A]">Việc cần xử lý</h3>
            <p className="mt-0.5 text-xs text-[#526075]">
              Lối tắt xử lý nhanh các đầu việc quan trọng trước khi chốt kỳ lương
            </p>
          </div>

          <div className="flex flex-1 flex-col gap-3">
            {/* Pending Leaves */}
            <div className="rounded-xl border border-[#DCE3EE] bg-[#F5F7FA]/70 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarClock
                    className={`h-4 w-4 ${pendingCount > 0 ? 'text-[#B45309]' : 'text-[#2B548E]'}`}
                  />
                  <span className="text-xs font-semibold text-[#0F172A]">Đơn nghỉ phép chờ duyệt</span>
                </div>
                <StatusBadge
                  label={pendingCount > 0 ? `${pendingCount} đơn` : 'Đã xử lý'}
                  tone={pendingCount > 0 ? 'warning' : 'success'}
                />
              </div>

              {(summary?.pendingLeavesPreview ?? []).length > 0 ? (
                <ul className="mt-2.5 space-y-1.5">
                  {summary?.pendingLeavesPreview.slice(0, 4).map((req) => (
                    <li
                      key={req.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-medium text-[#0F172A]">
                          {req.employeeName ?? `#${req.employeeId}`}
                        </span>
                        <span className="ml-1.5 text-[#526075]">
                          {formatDateVi(req.startDate)}
                          {req.endDate !== req.startDate ? `–${formatDateVi(req.endDate)}` : ''}
                        </span>
                      </div>
                      <span className="tabular-nums shrink-0 font-semibold text-[#B45309]">
                        {formatNumberVi(req.totalDays)} ngày
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 flex items-center gap-1.5 text-[11px] text-[#526075]">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#2B548E]" />
                  Không có đơn nghỉ phép nào đang chờ duyệt.
                </p>
              )}

              <button
                type="button"
                onClick={() => onNavigate('annual-leave')}
                className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#1B365D] transition-colors hover:text-[#2B548E]"
              >
                Mở màn Phép năm
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Mismatched Reconciliations */}
            <div className="rounded-xl border border-[#DCE3EE] bg-[#F5F7FA]/70 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {mismatchCount > 0 ? (
                    <AlertTriangle className="h-4 w-4 text-[#E85D1A]" />
                  ) : (
                    <GitCompareArrows className="h-4 w-4 text-[#2B548E]" />
                  )}
                  <span className="text-xs font-semibold text-[#0F172A]">Đối chiếu bảng công</span>
                </div>
                <StatusBadge
                  label={mismatchCount > 0 ? `${mismatchCount} dòng lệch` : 'Khớp'}
                  tone={mismatchCount > 0 ? 'danger' : 'success'}
                />
              </div>

              {(summary?.mismatchedProjectsPreview ?? []).length > 0 ? (
                <ul className="mt-2.5 space-y-1.5">
                  {summary?.mismatchedProjectsPreview.slice(0, 4).map((proj) => (
                    <li
                      key={proj.projectId}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#DCE3EE] bg-white px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="min-w-0 truncate font-medium text-[#0F172A]">
                        {proj.projectCode} — {proj.projectName}
                      </span>
                      <span className="tabular-nums shrink-0 font-semibold text-[#C2410C]">
                        {proj.mismatchCount} lệch
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 flex items-center gap-1.5 text-[11px] text-[#526075]">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#2B548E]" />
                  Không có dự án nào ghi nhận lệch công đối tác.
                </p>
              )}

              <button
                type="button"
                onClick={() => onNavigate('reconciliation')}
                className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#1B365D] transition-colors hover:text-[#2B548E]"
              >
                Mở màn Đối chiếu công
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Backup status */}
            <div className="mt-auto rounded-xl border border-[#DCE3EE] bg-white p-3.5">
              <div className="flex items-start gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EBF2FA] text-[#1B365D]">
                  <DatabaseBackup className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[#0F172A]">Sao lưu dữ liệu gần nhất</div>
                  <div className="tabular-nums mt-0.5 text-xs font-medium text-[#1B365D]">
                    {formatDateTimeVi(effectiveLastBackup)}
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('settings')}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#526075] transition-colors hover:text-[#1B365D]"
                  >
                    Quản lý Cài đặt & Sao lưu
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
