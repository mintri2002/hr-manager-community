import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import type {
  AllowanceCalcBasis,
  EmployeeStatus,
  KpiInputMode,
  OfficeAllowance,
  OfficeEmployee,
} from '../../shared/types';
import {
  ConfirmDialog,
  Drawer,
  EmptyState,
  MoneyInput,
  StatusBadge,
  useToast,
} from '../components/ui';
import {
  formatDateVi,
  formatNumberVi,
  formatPercent,
  formatVnd,
  getErrorMessage,
} from '../lib/format';

type EmployeeFormState = Omit<OfficeEmployee, 'id' | 'createdAt' | 'updatedAt'> & {
  id?: number;
};

const STATUS_META: Record<
  EmployeeStatus,
  { label: string; tone: 'success' | 'warning' | 'neutral' }
> = {
  active: { label: 'Đang làm', tone: 'success' },
  probation: { label: 'Thử việc', tone: 'warning' },
  inactive: { label: 'Đã nghỉ', tone: 'neutral' },
};

const ALLOWANCE_BASIS_LABEL: Record<AllowanceCalcBasis, string> = {
  work_days: 'Theo ngày đi làm',
  paid_days: 'Theo công hưởng lương',
  fixed: 'Cố định tháng',
};

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function createEmptyForm(existingCount: number): EmployeeFormState {
  const nextCode = `VP${String(existingCount + 1).padStart(3, '0')}`;
  return {
    employeeCode: nextCode,
    fullName: '',
    department: '',
    position: '',
    phone: '',
    citizenId: '',
    bankAccount: '',
    bankName: '',
    startDate: todayIso(),
    endDate: null,
    status: 'active',
    baseSalary: 0,
    insuranceSalary: 0,
    insuranceEnabled: true,
    bhxhRate: 8,
    bhytRate: 1.5,
    bhtnRate: 1,
    fixedDeduction: 0,
    kpiMode: 'percent',
    kpiBaseAmount: 0,
    annualLeaveQuota: 12,
    allowances: [],
    note: '',
  };
}

function toFormState(emp: OfficeEmployee): EmployeeFormState {
  return {
    id: emp.id,
    employeeCode: emp.employeeCode,
    fullName: emp.fullName,
    department: emp.department,
    position: emp.position,
    phone: emp.phone,
    citizenId: emp.citizenId,
    bankAccount: emp.bankAccount,
    bankName: emp.bankName,
    startDate: emp.startDate,
    endDate: emp.endDate,
    status: emp.status,
    baseSalary: emp.baseSalary,
    insuranceSalary: emp.insuranceSalary,
    insuranceEnabled: emp.insuranceEnabled,
    bhxhRate: emp.bhxhRate,
    bhytRate: emp.bhytRate,
    bhtnRate: emp.bhtnRate,
    fixedDeduction: emp.fixedDeduction,
    kpiMode: emp.kpiMode,
    kpiBaseAmount: emp.kpiBaseAmount,
    annualLeaveQuota: emp.annualLeaveQuota,
    allowances: emp.allowances.map((a) => ({ ...a })),
    note: emp.note,
  };
}

export function OfficeEmployeesPage(): React.ReactElement {
  const toast = useToast();

  const [employees, setEmployees] = useState<OfficeEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<EmployeeStatus | 'all'>('all');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<EmployeeFormState>(() => createEmptyForm(0));
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<OfficeEmployee | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<OfficeEmployee | null>(null);
  const [deactivating, setDeactivating] = useState(false);

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    try {
      const list = await window.hrApi.listOfficeEmployees({ status: 'all' });
      setEmployees(list);
    } catch (err) {
      toast.error(`Không thể tải danh sách nhân sự văn phòng: ${getErrorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadEmployees();
  }, [loadEmployees]);

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const emp of employees) {
      const d = emp.department.trim();
      if (d) set.add(d);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((emp) => {
      if (statusFilter !== 'all' && emp.status !== statusFilter) return false;
      if (departmentFilter && emp.department !== departmentFilter) return false;
      if (q) {
        const hay = [emp.employeeCode, emp.fullName, emp.position, emp.phone, emp.citizenId]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [employees, statusFilter, departmentFilter, search]);

  const stats = useMemo(() => {
    let active = 0;
    let probation = 0;
    let inactive = 0;
    for (const emp of employees) {
      if (emp.status === 'active') active += 1;
      else if (emp.status === 'probation') probation += 1;
      else inactive += 1;
    }
    return { total: employees.length, active, probation, inactive };
  }, [employees]);

  const openCreate = () => {
    setForm(createEmptyForm(employees.length));
    setDrawerOpen(true);
  };

  const openEdit = (emp: OfficeEmployee) => {
    setForm(toFormState(emp));
    setDrawerOpen(true);
  };

  const updateForm = <K extends keyof EmployeeFormState>(key: K, value: EmployeeFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const addAllowanceRow = () => {
    setForm((prev) => ({
      ...prev,
      allowances: [
        ...prev.allowances,
        { name: '', amount: 0, calcBasis: 'work_days' },
      ],
    }));
  };

  const updateAllowance = (index: number, patch: Partial<OfficeAllowance>) => {
    setForm((prev) => ({
      ...prev,
      allowances: prev.allowances.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  };

  const removeAllowance = (index: number) => {
    setForm((prev) => ({
      ...prev,
      allowances: prev.allowances.filter((_, i) => i !== index),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = form.employeeCode.trim();
    const name = form.fullName.trim();
    if (!code) {
      toast.warning('Vui lòng nhập Mã nhân viên.');
      return;
    }
    if (!name) {
      toast.warning('Vui lòng nhập Họ tên nhân viên.');
      return;
    }
    if (form.bhxhRate < 0 || form.bhytRate < 0 || form.bhtnRate < 0) {
      toast.warning('Tỷ lệ bảo hiểm không được nhỏ hơn 0.');
      return;
    }
    if (form.annualLeaveQuota < 0) {
      toast.warning('Định mức phép năm không được âm.');
      return;
    }

    setSaving(true);
    try {
      const payload: Omit<OfficeEmployee, 'id'> & { id?: number } = {
        ...form,
        employeeCode: code,
        fullName: name,
        department: form.department.trim(),
        position: form.position.trim(),
        phone: form.phone.trim(),
        citizenId: form.citizenId.trim(),
        bankAccount: form.bankAccount.trim(),
        bankName: form.bankName.trim(),
        endDate: form.endDate ? form.endDate : null,
        allowances: form.allowances
          .map((a) => ({ ...a, name: a.name.trim() }))
          .filter((a) => a.name.length > 0),
        note: form.note.trim(),
      };
      await window.hrApi.saveOfficeEmployee(payload);
      toast.success(form.id ? `Đã cập nhật hồ sơ ${name}.` : `Đã thêm nhân viên ${name}.`);
      setDrawerOpen(false);
      await loadEmployees();
    } catch (err) {
      toast.error(`Không thể lưu hồ sơ nhân viên: ${getErrorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await window.hrApi.deleteOfficeEmployee(deleteTarget.id);
      toast.success(
        `Đã xử lý xóa / chuyển ngừng làm việc cho ${deleteTarget.fullName}.`,
      );
      setDeleteTarget(null);
      await loadEmployees();
    } catch (err) {
      toast.error(`Không thể xóa nhân viên: ${getErrorMessage(err)}`);
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmDeactivate = async () => {
    if (!deactivateTarget) return;
    setDeactivating(true);
    try {
      await window.hrApi.saveOfficeEmployee({
        ...deactivateTarget,
        status: 'inactive',
        endDate: deactivateTarget.endDate ?? todayIso(),
      });
      toast.success(`Đã chuyển ${deactivateTarget.fullName} sang trạng thái Đã nghỉ.`);
      setDeactivateTarget(null);
      await loadEmployees();
    } catch (err) {
      toast.error(`Không thể cập nhật trạng thái: ${getErrorMessage(err)}`);
    } finally {
      setDeactivating(false);
    }
  };

  const handleReactivate = async (emp: OfficeEmployee) => {
    try {
      await window.hrApi.saveOfficeEmployee({
        ...emp,
        status: 'active',
        endDate: null,
      });
      toast.success(`Đã kích hoạt lại nhân viên ${emp.fullName}.`);
      await loadEmployees();
    } catch (err) {
      toast.error(`Không thể kích hoạt lại: ${getErrorMessage(err)}`);
    }
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-4">
      {/* Header & Summary pills */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE3EE] bg-white px-3 py-1 text-xs font-medium text-[#0F172A]">
            Tổng: <strong className="tabular-nums">{stats.total}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2B548E]/20 bg-[#EBF2FA] px-3 py-1 text-xs font-medium text-[#2B548E]">
            Đang làm: <strong className="tabular-nums">{stats.active}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B45309]/25 bg-[#FEF6E6] px-3 py-1 text-xs font-medium text-[#B45309]">
            Thử việc: <strong className="tabular-nums">{stats.probation}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#CBD5E1]/70 bg-[#F1F5F9] px-3 py-1 text-xs font-medium text-[#64748B]">
            Đã nghỉ: <strong className="tabular-nums">{stats.inactive}</strong>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadEmployees()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F5F7FA]"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#1B365D] ${loading ? 'animate-spin' : ''}`} />
            Tải lại
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#2B548E]"
          >
            <Plus className="h-4 w-4" />
            Thêm nhân viên
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#DCE3EE] bg-white p-3.5">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#526075]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo mã NV, họ tên, chức vụ, SĐT, CCCD..."
            className="w-full rounded-lg border border-[#DCE3EE] bg-[#F5F7FA] py-2 pr-3 pl-9 text-xs text-[#0F172A] outline-none transition-colors focus:border-[#1B365D] focus:bg-white focus:ring-2 focus:ring-[#1B365D]/15"
          />
        </div>

        <select
          value={departmentFilter}
          onChange={(e) => setDepartmentFilter(e.target.value)}
          aria-label="Lọc phòng ban"
          className="rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
        >
          <option value="">Tất cả phòng ban</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as EmployeeStatus | 'all')}
          aria-label="Lọc trạng thái"
          className="rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs text-[#0F172A] outline-none focus:border-[#1B365D]"
        >
          <option value="all">Tất cả trạng thái</option>
          <option value="active">Đang làm</option>
          <option value="probation">Thử việc</option>
          <option value="inactive">Đã nghỉ</option>
        </select>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white shadow-[0_1px_2px_rgba(8,48,24,0.04)]">
        {loading && employees.length === 0 ? (
          <div className="flex h-48 items-center justify-center gap-2 text-sm text-[#526075]">
            <RefreshCw className="h-4 w-4 animate-spin text-[#1B365D]" />
            Đang tải danh sách nhân sự văn phòng...
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title={
                employees.length === 0
                  ? 'Chưa có nhân viên văn phòng nào'
                  : 'Không tìm thấy nhân viên phù hợp'
              }
              description={
                employees.length === 0
                  ? 'Bắt đầu thêm hồ sơ nhân viên nội bộ để chấm công, theo dõi phép năm và tính lương.'
                  : 'Hãy thử thay đổi từ khóa tìm kiếm hoặc bộ lọc phòng ban / trạng thái.'
              }
              action={
                employees.length === 0 ? (
                  <button
                    type="button"
                    onClick={openCreate}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2B548E]"
                  >
                    <Plus className="h-4 w-4" />
                    Thêm nhân viên đầu tiên
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#DCE3EE] bg-[#F5F7FA] text-left text-[11px] font-semibold text-[#526075]">
                  <th className="whitespace-nowrap px-4 py-3">Mã NV</th>
                  <th className="min-w-[180px] px-4 py-3">Họ tên & Chức vụ</th>
                  <th className="whitespace-nowrap px-4 py-3">Phòng ban</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">Lương cơ bản</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">Phụ cấp</th>
                  <th className="whitespace-nowrap px-4 py-3 text-center">Bảo hiểm</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">KPI</th>
                  <th className="whitespace-nowrap px-4 py-3 text-center">Phép/năm</th>
                  <th className="whitespace-nowrap px-4 py-3 text-center">Trạng thái</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF3EF]">
                {filteredEmployees.map((emp) => {
                  const totalAllowance = emp.allowances.reduce((s, a) => s + (a.amount || 0), 0);
                  const totalInsRate = emp.bhxhRate + emp.bhytRate + emp.bhtnRate;
                  const statusMeta = STATUS_META[emp.status];
                  return (
                    <tr
                      key={emp.id}
                      className={`transition-colors hover:bg-[#F5F7FA] ${emp.status === 'inactive' ? 'opacity-70' : ''}`}
                    >
                      <td className="tabular-nums whitespace-nowrap px-4 py-3 font-semibold text-[#1B365D]">
                        {emp.employeeCode}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0F172A]">{emp.fullName}</div>
                        <div className="mt-0.5 text-[11px] text-[#526075]">
                          {emp.position || 'Chưa cập nhật chức vụ'}
                          {emp.startDate ? ` · Vào ${formatDateVi(emp.startDate)}` : ''}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-[#0F172A]">
                        {emp.department || '—'}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-4 py-3 text-right font-semibold text-[#0F172A]">
                        {formatVnd(emp.baseSalary)}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-4 py-3 text-right">
                        <div className="font-medium text-[#0F172A]">
                          {formatVnd(totalAllowance)}
                        </div>
                        <div className="text-[10px] text-[#526075]">
                          {emp.allowances.length} khoản
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        {emp.insuranceEnabled ? (
                          <div>
                            <StatusBadge label={formatPercent(totalInsRate)} tone="brand" />
                            <div className="tabular-nums mt-0.5 text-[10px] text-[#526075]">
                              {formatVnd(emp.insuranceSalary)}
                            </div>
                          </div>
                        ) : (
                          <StatusBadge label="Không đóng" tone="neutral" />
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {emp.kpiMode === 'percent' ? (
                          <div>
                            <span className="text-[11px] font-medium text-[#0F172A]">Theo %</span>
                            <div className="tabular-nums text-[10px] text-[#526075]">
                              Mốc: {formatVnd(emp.kpiBaseAmount)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#526075]">Nhập trực tiếp</span>
                        )}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-4 py-3 text-center font-medium text-[#0F172A]">
                        {formatNumberVi(emp.annualLeaveQuota)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(emp)}
                            title="Sửa hồ sơ"
                            className="rounded-lg p-1.5 text-[#526075] transition-colors hover:bg-[#EBF2FA] hover:text-[#1B365D]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {emp.status === 'inactive' ? (
                            <button
                              type="button"
                              onClick={() => void handleReactivate(emp)}
                              title="Kích hoạt làm việc lại"
                              className="rounded-lg p-1.5 text-[#2B548E] transition-colors hover:bg-[#EBF2FA]"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setDeactivateTarget(emp)}
                              title="Chuyển trạng thái Đã nghỉ"
                              className="rounded-lg p-1.5 text-[#B45309] transition-colors hover:bg-[#FEF6E6]"
                            >
                              <UserMinus className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(emp)}
                            title="Xóa / Ngừng hoạt động"
                            className="rounded-lg p-1.5 text-[#526075] transition-colors hover:bg-[#FFF1E8] hover:text-[#C2410C]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add/Edit Employee Drawer */}
      <Drawer
        open={drawerOpen}
        title={form.id ? `Sửa hồ sơ — ${form.fullName}` : 'Thêm nhân viên văn phòng mới'}
        subtitle="Thiết lập thông tin cá nhân, lương cơ bản, phụ cấp động, bảo hiểm, KPI và phép năm"
        onClose={() => setDrawerOpen(false)}
        widthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              disabled={saving}
              onClick={() => setDrawerOpen(false)}
              className="rounded-lg border border-[#DCE3EE] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-60"
            >
              Hủy
            </button>
            <button
              type="submit"
              form="office-employee-form"
              disabled={saving}
              className="rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2B548E] disabled:opacity-60"
            >
              {saving ? 'Đang lưu...' : form.id ? 'Lưu thay đổi' : 'Tạo nhân viên'}
            </button>
          </>
        }
      >
        <form id="office-employee-form" onSubmit={handleSave} className="space-y-5">
          {/* Section 1: Personal Info */}
          <section className="space-y-3 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA]/50 p-4">
            <h3 className="text-xs font-bold tracking-wide text-[#1B365D] uppercase">
              1. Thông tin cá nhân & công việc
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                  Mã nhân viên <span className="text-[#C2410C]">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={form.employeeCode}
                  onChange={(e) => updateForm('employeeCode', e.target.value)}
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                  Họ và tên <span className="text-[#C2410C]">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={form.fullName}
                  onChange={(e) => updateForm('fullName', e.target.value)}
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D] focus:ring-2 focus:ring-[#1B365D]/15"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">Phòng ban</label>
                <input
                  type="text"
                  list="office-dept-list"
                  value={form.department}
                  onChange={(e) => updateForm('department', e.target.value)}
                  placeholder="Vd: Hành chính - Nhân sự"
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
                />
                <datalist id="office-dept-list">
                  {departments.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">Chức vụ</label>
                <input
                  type="text"
                  value={form.position}
                  onChange={(e) => updateForm('position', e.target.value)}
                  placeholder="Vd: Chuyên viên nhân sự"
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">Số điện thoại</label>
                <input
                  type="text"
                  value={form.phone}
                  onChange={(e) => updateForm('phone', e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">Số CCCD</label>
                <input
                  type="text"
                  value={form.citizenId}
                  onChange={(e) => updateForm('citizenId', e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">STK ngân hàng</label>
                <input
                  type="text"
                  value={form.bankAccount}
                  onChange={(e) => updateForm('bankAccount', e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">Tên ngân hàng</label>
                <input
                  type="text"
                  value={form.bankName}
                  onChange={(e) => updateForm('bankName', e.target.value)}
                  placeholder="Vd: Vietcombank"
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">Ngày vào làm</label>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => updateForm('startDate', e.target.value)}
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">Ngày nghỉ việc</label>
                <input
                  type="date"
                  value={form.endDate ?? ''}
                  onChange={(e) => updateForm('endDate', e.target.value ? e.target.value : null)}
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">Trạng thái</label>
                <select
                  value={form.status}
                  onChange={(e) => updateForm('status', e.target.value as EmployeeStatus)}
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
                >
                  <option value="active">Đang làm</option>
                  <option value="probation">Thử việc</option>
                  <option value="inactive">Đã nghỉ</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                  Định mức phép năm / năm
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={form.annualLeaveQuota}
                  onChange={(e) =>
                    updateForm('annualLeaveQuota', Number.parseFloat(e.target.value) || 0)
                  }
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-xs outline-none focus:border-[#1B365D]"
                />
              </div>
            </div>
          </section>

          {/* Section 2: Salary & Allowances */}
          <section className="space-y-3 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA]/50 p-4">
            <h3 className="text-xs font-bold tracking-wide text-[#1B365D] uppercase">
              2. Lương cơ bản & Phụ cấp động
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                  Lương cơ bản / tháng
                </label>
                <MoneyInput
                  value={form.baseSalary}
                  onChange={(val) => updateForm('baseSalary', val)}
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-[#0F172A]">Lương đóng bảo hiểm</label>
                  <button
                    type="button"
                    onClick={() => updateForm('insuranceSalary', form.baseSalary)}
                    className="text-[11px] font-medium text-[#1B365D] hover:underline"
                  >
                    Bằng lương CB
                  </button>
                </div>
                <MoneyInput
                  value={form.insuranceSalary}
                  onChange={(val) => updateForm('insuranceSalary', val)}
                />
              </div>
            </div>

            <div className="pt-2">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#0F172A]">
                  Danh sách phụ cấp ({form.allowances.length})
                </span>
                <button
                  type="button"
                  onClick={addAllowanceRow}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#1B365D]/30 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1B365D] hover:bg-[#EBF2FA]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Thêm phụ cấp
                </button>
              </div>

              {form.allowances.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[#C5D0E0] bg-white px-3 py-3 text-center text-xs text-[#526075]">
                  Chưa có phụ cấp nào. Nhấn &ldquo;Thêm phụ cấp&rdquo; (vd: Ăn trưa, Xăng xe, Điện thoại, Chức vụ).
                </p>
              ) : (
                <div className="space-y-2">
                  {form.allowances.map((item, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-1 gap-2 rounded-lg border border-[#DCE3EE] bg-white p-2.5 sm:grid-cols-[1fr_140px_170px_32px] sm:items-center"
                    >
                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) => updateAllowance(idx, { name: e.target.value })}
                        placeholder="Tên phụ cấp (vd: Ăn trưa)"
                        className="w-full rounded-lg border border-[#DCE3EE] px-2.5 py-1.5 text-xs outline-none focus:border-[#1B365D]"
                      />
                      <MoneyInput
                        value={item.amount}
                        onChange={(val) => updateAllowance(idx, { amount: val })}
                        className="py-1.5 text-xs"
                      />
                      <select
                        value={item.calcBasis}
                        onChange={(e) =>
                          updateAllowance(idx, {
                            calcBasis: e.target.value as AllowanceCalcBasis,
                          })
                        }
                        className="w-full rounded-lg border border-[#DCE3EE] bg-white px-2 py-1.5 text-xs outline-none focus:border-[#1B365D]"
                      >
                        {(Object.keys(ALLOWANCE_BASIS_LABEL) as AllowanceCalcBasis[]).map((k) => (
                          <option key={k} value={k}>
                            {ALLOWANCE_BASIS_LABEL[k]}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => removeAllowance(idx)}
                        aria-label="Xóa dòng phụ cấp"
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[#526075] hover:bg-[#FFF1E8] hover:text-[#C2410C]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Section 3: Insurance & Deductions */}
          <section className="space-y-3 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA]/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold tracking-wide text-[#1B365D] uppercase">
                3. Bảo hiểm & Khấu trừ cố định
              </h3>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#0F172A]">
                <input
                  type="checkbox"
                  checked={form.insuranceEnabled}
                  onChange={(e) => updateForm('insuranceEnabled', e.target.checked)}
                  className="h-4 w-4 rounded border-[#C5D0E0] accent-[#1B365D]"
                />
                Có đóng bảo hiểm
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">BHXH (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  disabled={!form.insuranceEnabled}
                  value={form.bhxhRate}
                  onChange={(e) => updateForm('bhxhRate', Number.parseFloat(e.target.value) || 0)}
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-xs outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">BHYT (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  disabled={!form.insuranceEnabled}
                  value={form.bhytRate}
                  onChange={(e) => updateForm('bhytRate', Number.parseFloat(e.target.value) || 0)}
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-xs outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">BHTN (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  disabled={!form.insuranceEnabled}
                  value={form.bhtnRate}
                  onChange={(e) => updateForm('bhtnRate', Number.parseFloat(e.target.value) || 0)}
                  className="tabular-nums w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-right text-xs outline-none focus:border-[#1B365D] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                  Khấu trừ cố định
                </label>
                <MoneyInput
                  value={form.fixedDeduction}
                  onChange={(val) => updateForm('fixedDeduction', val)}
                  className="py-2 text-xs"
                />
              </div>
            </div>
          </section>

          {/* Section 4: KPI & Note */}
          <section className="space-y-3 rounded-xl border border-[#DCE3EE] bg-[#F5F7FA]/50 p-4">
            <h3 className="text-xs font-bold tracking-wide text-[#1B365D] uppercase">
              4. Chế độ tính KPI & Ghi chú
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                  Cách tính thưởng KPI
                </label>
                <select
                  value={form.kpiMode}
                  onChange={(e) => updateForm('kpiMode', e.target.value as KpiInputMode)}
                  className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
                >
                  <option value="percent">Theo % × Mức thưởng KPI chuẩn</option>
                  <option value="manual">Nhập trực tiếp số tiền trong bảng lương</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#0F172A]">
                  Mức thưởng KPI chuẩn (100%)
                </label>
                <MoneyInput
                  value={form.kpiBaseAmount}
                  disabled={form.kpiMode === 'manual'}
                  onChange={(val) => updateForm('kpiBaseAmount', val)}
                  className="py-2 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#0F172A]">Ghi chú hồ sơ</label>
              <textarea
                rows={2}
                value={form.note}
                onChange={(e) => updateForm('note', e.target.value)}
                placeholder="Ghi chú nội bộ (không bắt buộc)..."
                className="w-full rounded-lg border border-[#DCE3EE] bg-white px-3 py-2 text-xs outline-none focus:border-[#1B365D]"
              />
            </div>
          </section>
        </form>
      </Drawer>

      {/* Deactivate Confirmation */}
      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        title="Xác nhận chuyển trạng thái nghỉ việc"
        message={
          deactivateTarget ? (
            <p>
              Chuyển nhân viên <strong>{deactivateTarget.fullName}</strong> ({deactivateTarget.employeeCode}) sang trạng thái <strong>Đã nghỉ</strong>? Lịch sử chấm công, phép năm và bảng lương các tháng trước vẫn được giữ nguyên.
            </p>
          ) : null
        }
        confirmLabel="Chuyển sang Đã nghỉ"
        tone="warning"
        loading={deactivating}
        onConfirm={() => void handleConfirmDeactivate()}
        onCancel={() => setDeactivateTarget(null)}
      />

      {/* Delete / Soft-deactivate Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Xóa hoặc ngừng hoạt động nhân viên"
        message={
          deleteTarget ? (
            <div className="space-y-2">
              <p>
                Bạn muốn xóa hồ sơ <strong>{deleteTarget.fullName}</strong> ({deleteTarget.employeeCode})?
              </p>
              <p className="rounded-lg border border-[#B45309]/25 bg-[#FEF6E6] px-3 py-2 text-xs text-[#92400E]">
                Lưu ý an toàn: Nếu nhân viên đã có phiếu tạm ứng hoặc bản chụp bảng lương lịch sử, hệ thống sẽ tự động chuyển sang trạng thái <strong>Đã nghỉ</strong> để bảo toàn dữ liệu kế toán. Ngược lại, hồ sơ sẽ bị xóa vĩnh viễn.
              </p>
            </div>
          ) : null
        }
        confirmLabel="Xác nhận thực hiện"
        tone="danger"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
