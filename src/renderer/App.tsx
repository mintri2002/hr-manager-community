import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import appMark from './assets/app-mark.png';
import type { AppSettings, BackupStatus, PeriodStatus } from '../shared/types';
import { FirstRunBackupModal } from './components/FirstRunBackupModal';
import { MissingBackupBanner } from './components/MissingBackupBanner';
import { ALL_NAV_ITEMS, Sidebar, type ScreenId } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { EmptyState, useToast } from './components/ui';
import { currentMonthKey, formatMonthVi, getErrorMessage } from './lib/format';
import { AnnualLeavePage } from './pages/AnnualLeavePage';
import { DashboardPage } from './pages/DashboardPage';
import { OfficeAttendancePage } from './pages/OfficeAttendancePage';
import { OfficeEmployeesPage } from './pages/OfficeEmployeesPage';
import { OfficePayrollPage } from './pages/OfficePayrollPage';
import { OutsourcedWorkersPage } from './pages/OutsourcedWorkersPage';
import { PartnerReconciliationPage } from './pages/PartnerReconciliationPage';
import { ProjectAttendancePage } from './pages/ProjectAttendancePage';
import { ProjectPayrollPage } from './pages/ProjectPayrollPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ReportsPayslipsPage } from './pages/ReportsPayslipsPage';
import { SalaryAdvancesPage } from './pages/SalaryAdvancesPage';
import { SettingsBackupPage } from './pages/SettingsBackupPage';

function PlaceholderScreen({
  screenId,
  month,
}: {
  screenId: ScreenId;
  month: string;
}): React.ReactElement {
  const nav = ALL_NAV_ITEMS.find((item) => item.id === screenId);
  const Icon = nav?.icon;
  return (
    <div className="mx-auto max-w-4xl py-8">
      <EmptyState
        icon={Icon ? <Icon className="h-5 w-5" /> : undefined}
        title={`${nav?.label ?? screenId} — Kỳ Tháng ${formatMonthVi(month)}`}
        description={
          nav?.description ??
          'Màn hình này đã được gắn kết vào khung điều hướng và IPC bridge, sẵn sàng hiển thị dữ liệu nghiệp vụ.'
        }
      />
    </div>
  );
}

export function App(): React.ReactElement {
  const toast = useToast();

  const [activeScreen, setActiveScreen] = useState<ScreenId>('dashboard');
  const [month, setMonth] = useState<string>(() => currentMonthKey());
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const [officePeriodStatus, setOfficePeriodStatus] = useState<PeriodStatus>('draft');
  const [loading, setLoading] = useState(true);
  const [backingUp, setBackingUp] = useState(false);
  const [savingFirstRun, setSavingFirstRun] = useState(false);

  const loadShellState = useCallback(async (targetMonth: string) => {
    const [loadedSettings, loadedBackup, period] = await Promise.all([
      window.hrApi.getSettings(),
      window.hrApi.getBackupStatus(),
      window.hrApi.getPeriod(targetMonth),
    ]);
    setSettings(loadedSettings);
    setBackupStatus(loadedBackup);
    setOfficePeriodStatus(period.officeStatus);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await loadShellState(month);
      } catch (err) {
        if (active) {
          toast.error(`Không thể khởi tạo dữ liệu ứng dụng: ${getErrorMessage(err)}`);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadShellState, month, toast]);

  const refreshBackupStatus = useCallback(async () => {
    try {
      const next = await window.hrApi.getBackupStatus();
      setBackupStatus(next);
    } catch (err) {
      toast.error(`Không thể kiểm tra thư mục sao lưu: ${getErrorMessage(err)}`);
    }
  }, [toast]);

  const handleBackupNow = useCallback(async () => {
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
  }, [refreshBackupStatus, toast]);

  const handleSelectBackupDir = useCallback(async () => {
    try {
      const res = await window.hrApi.selectBackupDir();
      setBackupStatus(res.status);
      if (res.dir) {
        const nextSettings = await window.hrApi.getSettings();
        setSettings(nextSettings);
        if (res.ok) {
          toast.success('Đã cập nhật thư mục sao lưu.');
        } else {
          toast.warning(res.status.errorMessage ?? 'Thư mục vừa chọn hiện không có quyền ghi.');
        }
      }
    } catch (err) {
      toast.error(`Không thể chọn thư mục sao lưu: ${getErrorMessage(err)}`);
    }
  }, [toast]);

  const handleOpenBackupDir = useCallback(async () => {
    try {
      const res = await window.hrApi.openBackupDir();
      if (!res.ok) {
        toast.error(res.message ?? 'Không thể mở thư mục sao lưu.');
      }
    } catch (err) {
      toast.error(`Không thể mở thư mục sao lưu: ${getErrorMessage(err)}`);
    }
  }, [toast]);

  const handleUseSuggestedBackupDir = useCallback(async () => {
    if (!backupStatus) return;
    setSavingFirstRun(true);
    try {
      const nextSettings = await window.hrApi.updateSettings({
        backupDir: backupStatus.suggestedBackupDir,
        hasCompletedBackupSetup: true,
      });
      setSettings(nextSettings);
      const nextStatus = await window.hrApi.getBackupStatus();
      setBackupStatus(nextStatus);
      if (nextStatus.isBackupDirAvailable) {
        toast.success(`Đã thiết lập thư mục sao lưu: ${nextStatus.backupDir}`);
      } else {
        toast.warning(
          nextStatus.errorMessage ??
            'Không thể tạo thư mục gợi ý. Vui lòng chọn một thư mục khác.',
        );
      }
    } catch (err) {
      toast.error(`Không thể thiết lập thư mục sao lưu: ${getErrorMessage(err)}`);
    } finally {
      setSavingFirstRun(false);
    }
  }, [backupStatus, toast]);

  const activeNav = useMemo(
    () => ALL_NAV_ITEMS.find((item) => item.id === activeScreen),
    [activeScreen],
  );

  const showFirstRunModal = Boolean(
    !loading && settings && !settings.backupDir && backupStatus,
  );
  const showMissingBanner = Boolean(
    !loading && backupStatus && backupStatus.backupDir && !backupStatus.isBackupDirAvailable,
  );

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-[#F5F7FA]">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border border-[#DCE3EE] bg-white p-1.5 shadow-md">
            <img
              src={appMark}
              alt="HR Manager Community Logo"
              className="h-full w-full object-contain"
            />
          </div>
          <div className="flex items-center gap-2 text-sm font-medium text-[#526075]">
            <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
            Đang khởi động HR Manager Community...
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full overflow-hidden bg-[#F5F7FA] text-[#0F172A]">
      <Sidebar
        activeScreen={activeScreen}
        onSelectScreen={setActiveScreen}
        companyName={settings?.company.name ?? 'HR Manager'}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar
          title={activeNav?.label ?? 'HR Manager Community'}
          month={month}
          onChangeMonth={setMonth}
          officePeriodStatus={officePeriodStatus}
          backupStatus={backupStatus}
          backingUp={backingUp}
          onBackupNow={handleBackupNow}
          onSelectBackupDir={handleSelectBackupDir}
          onOpenBackupDir={handleOpenBackupDir}
        />

        {showMissingBanner && backupStatus?.backupDir && (
          <MissingBackupBanner
            backupDir={backupStatus.backupDir}
            errorMessage={backupStatus.errorMessage}
            onReselect={handleSelectBackupDir}
          />
        )}

        <main className="flex-1 overflow-y-auto p-5">
          {activeScreen === 'dashboard' ? (
            <DashboardPage
              month={month}
              onNavigate={setActiveScreen}
              lastBackupAt={backupStatus?.lastBackupAt ?? null}
            />
          ) : activeScreen === 'office-employees' ? (
            <OfficeEmployeesPage />
          ) : activeScreen === 'office-attendance' ? (
            <OfficeAttendancePage
              month={month}
              onPeriodStatusChange={setOfficePeriodStatus}
            />
          ) : activeScreen === 'annual-leave' ? (
            <AnnualLeavePage month={month} />
          ) : activeScreen === 'office-payroll' ? (
            <OfficePayrollPage
              month={month}
              onPeriodStatusChange={setOfficePeriodStatus}
            />
          ) : activeScreen === 'projects' ? (
            <ProjectsPage />
          ) : activeScreen === 'outsourced-workers' ? (
            <OutsourcedWorkersPage />
          ) : activeScreen === 'project-attendance' ? (
            <ProjectAttendancePage month={month} />
          ) : activeScreen === 'reconciliation' ? (
            <PartnerReconciliationPage month={month} />
          ) : activeScreen === 'salary-advances' ? (
            <SalaryAdvancesPage month={month} />
          ) : activeScreen === 'project-payroll' ? (
            <ProjectPayrollPage month={month} />
          ) : activeScreen === 'payslips' ? (
            <ReportsPayslipsPage
              month={month}
              roundingStep={settings?.roundingStep ?? 1}
              companyInfo={settings?.company}
            />
          ) : activeScreen === 'settings' && settings ? (
            <SettingsBackupPage
              settings={settings}
              backupStatus={backupStatus}
              onSettingsChanged={setSettings}
              onBackupStatusChanged={setBackupStatus}
              onDataRestored={async () => {
                await loadShellState(month);
              }}
            />
          ) : (
            <PlaceholderScreen screenId={activeScreen} month={month} />
          )}
        </main>
      </div>

      <FirstRunBackupModal
        open={showFirstRunModal}
        suggestedDir={backupStatus?.suggestedBackupDir ?? ''}
        saving={savingFirstRun}
        onUseSuggested={handleUseSuggestedBackupDir}
        onChooseOther={handleSelectBackupDir}
      />
    </div>
  );
}
