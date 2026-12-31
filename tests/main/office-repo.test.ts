import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../../src/main/db/database';
import { createAdvance } from '../../src/main/db/advances-repo';
import { saveSettings } from '../../src/main/db/settings-repo';
import {
  applyOfficeHoliday,
  approveLeaveRequest,
  cancelLeaveRequest,
  createLeaveRequest,
  deleteOrDeactivateOfficeEmployee,
  fillOfficeAttendanceDefaults,
  getOfficeAttendanceMonth,
  getOfficePayrollSheet,
  getOrCreatePayrollPeriod,
  listAnnualLeaveBalances,
  listLeaveRequests,
  listOfficeEmployees,
  lockOfficePeriod,
  previewLeaveApproval,
  refreshOfficePeriodRates,
  rejectLeaveRequest,
  saveAnnualLeaveBalance,
  saveOfficeEmployee,
  saveOfficePayrollInput,
  unlockOfficePeriod,
  updateOfficeStandardDays,
  upsertOfficeAttendanceCells,
} from '../../src/main/db/office-repo';
import type { OfficeAllowance, OfficeEmployee } from '../../src/shared/types';

const tempDirs: string[] = [];

function createTempAppDb(): AppDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hr_manager-hr-t3-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'hr_manager.db');
  const appDb = new AppDatabase(dbPath);
  appDb.open();
  return appDb;
}

function makeEmployeeInput(
  overrides: Partial<Omit<OfficeEmployee, 'id' | 'allowances'>> = {},
): Omit<OfficeEmployee, 'id' | 'allowances'> {
  return {
    employeeCode: 'NV001',
    fullName: 'Nguyễn Văn An',
    department: 'Kinh doanh',
    position: 'Nhân viên',
    phone: '0901234567',
    citizenId: '079090001234',
    bankAccount: '123456789',
    bankName: 'Vietcombank',
    startDate: '2026-01-01',
    endDate: null,
    status: 'active',
    baseSalary: 10_000_000,
    insuranceSalary: 5_000_000,
    insuranceEnabled: true,
    bhxhRate: 8,
    bhytRate: 1.5,
    bhtnRate: 1,
    fixedDeduction: 0,
    kpiMode: 'percent',
    kpiBaseAmount: 2_000_000,
    annualLeaveQuota: 12,
    note: '',
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('office-repo: employees, attendance, annual leave SSoT & payroll snapshots', () => {
  it('test_approve_annual_leave_skips_weekends_and_computes_used_days_without_double_counting', () => {
    const db = createTempAppDb();
    saveSettings(db, { workSchedule: 'mon_fri' });

    const emp = saveOfficeEmployee(db, makeEmployeeInput({ annualLeaveQuota: 12 }), []);
    // 2026-11-06 is Friday, 2026-11-07 Saturday, 2026-11-08 Sunday, 2026-11-09 Monday
    const req = createLeaveRequest(db, {
      employeeId: emp.id,
      leaveType: 'annual',
      otherRegimePaid: false,
      startDate: '2026-11-06',
      endDate: '2026-11-09',
      session: 'full',
      reason: 'Nghỉ phép gia đình',
    });

    expect(req.status).toBe('pending');
    expect(req.totalDays).toBe(2);

    const preview = previewLeaveApproval(db, req.id);
    expect(preview.workingDates).toEqual(['2026-11-06', '2026-11-09']);
    expect(preview.conflictDates).toEqual([]);
    expect(preview.remainingAfter).toBe(10);
    expect(preview.willOverdraft).toBe(false);

    const approved = approveLeaveRequest(db, req.id, 'overwrite', false);
    expect(approved.status).toBe('approved');

    const attRows = getOfficeAttendanceMonth(db, '2026-11');
    expect(attRows).toHaveLength(2);
    expect(attRows.map((r) => ({ date: r.workDate, code: r.code, lr: r.leaveRequestId }))).toEqual([
      { date: '2026-11-06', code: 'P', lr: req.id },
      { date: '2026-11-09', code: 'P', lr: req.id },
    ]);

    const balances = listAnnualLeaveBalances(db, 2026);
    expect(balances).toHaveLength(1);
    expect(balances[0].totalQuota).toBe(12);
    expect(balances[0].usedDays).toBe(2);
    expect(balances[0].remainingDays).toBe(10);

    // Ensure used_days is NOT stored in annual_leave_balances table
    const cols = db
      .getRawDb()
      .prepare('PRAGMA table_info(annual_leave_balances)')
      .all() as Array<{ name: string }>;
    expect(cols.map((c) => c.name)).not.toContain('used_days');

    // Half-day P/2 in attendance directly updates usedDays to 2.5
    upsertOfficeAttendanceCells(db, '2026-11', [
      {
        employeeId: emp.id,
        workDate: '2026-11-10',
        code: 'P/2',
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        leaveRequestId: null,
        note: '',
      },
    ]);
    const updatedBalances = listAnnualLeaveBalances(db, 2026);
    expect(updatedBalances[0].usedDays).toBe(2.5);
    expect(updatedBalances[0].remainingDays).toBe(9.5);
    db.close();
  });

  it('test_leave_conflict_modes_overwrite_and_fill_empty', () => {
    const db = createTempAppDb();
    saveSettings(db, { workSchedule: 'mon_fri' });

    const emp = saveOfficeEmployee(db, makeEmployeeInput({ annualLeaveQuota: 12 }), []);

    // Pre-fill Friday 2026-11-06 as 'X'
    upsertOfficeAttendanceCells(db, '2026-11', [
      {
        employeeId: emp.id,
        workDate: '2026-11-06',
        code: 'X',
        otNormal: 1.5,
        otWeekend: 0,
        otHoliday: 0,
        leaveRequestId: null,
        note: 'Đi làm',
      },
    ]);

    const req1 = createLeaveRequest(db, {
      employeeId: emp.id,
      leaveType: 'annual',
      otherRegimePaid: false,
      startDate: '2026-11-06',
      endDate: '2026-11-09',
      session: 'full',
      reason: 'Thử fill_empty',
    });

    const preview1 = previewLeaveApproval(db, req1.id);
    expect(preview1.workingDates).toEqual(['2026-11-06', '2026-11-09']);
    expect(preview1.conflictDates).toEqual([{ workDate: '2026-11-06', existingCode: 'X' }]);

    approveLeaveRequest(db, req1.id, 'fill_empty', false);

    let attRows = getOfficeAttendanceMonth(db, '2026-11');
    const fri1 = attRows.find((r) => r.workDate === '2026-11-06');
    const mon1 = attRows.find((r) => r.workDate === '2026-11-09');
    expect(fri1?.code).toBe('X');
    expect(fri1?.leaveRequestId).toBeNull();
    expect(mon1?.code).toBe('P');
    expect(mon1?.leaveRequestId).toBe(req1.id);
    expect(listAnnualLeaveBalances(db, 2026)[0].usedDays).toBe(1);

    // Now request overwrite covering Fri 2026-11-06 only
    const req2 = createLeaveRequest(db, {
      employeeId: emp.id,
      leaveType: 'annual',
      otherRegimePaid: false,
      startDate: '2026-11-06',
      endDate: '2026-11-06',
      session: 'full',
      reason: 'Thử overwrite',
    });

    approveLeaveRequest(db, req2.id, 'overwrite', false);

    attRows = getOfficeAttendanceMonth(db, '2026-11');
    const fri2 = attRows.find((r) => r.workDate === '2026-11-06');
    expect(fri2?.code).toBe('P');
    expect(fri2?.leaveRequestId).toBe(req2.id);
    expect(fri2?.otNormal).toBe(1.5); // preserves existing OT
    expect(listAnnualLeaveBalances(db, 2026)[0].usedDays).toBe(2);
    db.close();
  });

  it('test_unpaid_and_other_regime_leave_do_not_consume_annual_quota', () => {
    const db = createTempAppDb();
    saveSettings(db, { workSchedule: 'mon_fri' });

    const emp = saveOfficeEmployee(db, makeEmployeeInput({ annualLeaveQuota: 12 }), []);

    // Unpaid leave -> KL
    const unpaidReq = createLeaveRequest(db, {
      employeeId: emp.id,
      leaveType: 'unpaid',
      otherRegimePaid: false,
      startDate: '2026-11-02',
      endDate: '2026-11-02',
      session: 'full',
      reason: 'Việc riêng không lương',
    });
    approveLeaveRequest(db, unpaidReq.id, 'overwrite', false);

    // Other regime paid -> CD
    const paidRegimeReq = createLeaveRequest(db, {
      employeeId: emp.id,
      leaveType: 'other_regime',
      otherRegimePaid: true,
      startDate: '2026-11-03',
      endDate: '2026-11-03',
      session: 'full',
      reason: 'Nghỉ cưới theo chế độ',
    });
    approveLeaveRequest(db, paidRegimeReq.id, 'overwrite', false);

    // Other regime unpaid -> KL
    const unpaidRegimeReq = createLeaveRequest(db, {
      employeeId: emp.id,
      leaveType: 'other_regime',
      otherRegimePaid: false,
      startDate: '2026-11-04',
      endDate: '2026-11-04',
      session: 'full',
      reason: 'Nghỉ thai sản BHXH chi trả',
    });
    approveLeaveRequest(db, unpaidRegimeReq.id, 'overwrite', false);

    const attRows = getOfficeAttendanceMonth(db, '2026-11');
    const byDate = new Map(attRows.map((r) => [r.workDate, r.code]));
    expect(byDate.get('2026-11-02')).toBe('KL');
    expect(byDate.get('2026-11-03')).toBe('CD');
    expect(byDate.get('2026-11-04')).toBe('KL');

    const balances = listAnnualLeaveBalances(db, 2026);
    expect(balances[0].usedDays).toBe(0);
    expect(balances[0].remainingDays).toBe(12);
    db.close();
  });

  it('test_leave_overdraft_warns_and_cancel_blocked_when_locked', () => {
    const db = createTempAppDb();
    saveSettings(db, { workSchedule: 'mon_fri' });

    const emp = saveOfficeEmployee(db, makeEmployeeInput({ annualLeaveQuota: 2 }), []);
    saveAnnualLeaveBalance(db, {
      employeeId: emp.id,
      year: 2026,
      carryOverDays: 0,
      annualQuotaDays: 2,
      adjustmentDays: 0,
      adjustmentNote: '',
    });

    // Request 3 working days (Mon 2026-11-02 .. Wed 2026-11-04) > 2 quota
    const req = createLeaveRequest(db, {
      employeeId: emp.id,
      leaveType: 'annual',
      otherRegimePaid: false,
      startDate: '2026-11-02',
      endDate: '2026-11-04',
      session: 'full',
      reason: 'Xin ứng phép năm',
    });

    const preview = previewLeaveApproval(db, req.id);
    expect(preview.workingDates).toEqual(['2026-11-02', '2026-11-03', '2026-11-04']);
    expect(preview.remainingAfter).toBe(-1);
    expect(preview.willOverdraft).toBe(true);

    // Must fail when allowOverdraft = false
    expect(() => approveLeaveRequest(db, req.id, 'overwrite', false)).toThrow();
    expect(listLeaveRequests(db, { employeeId: emp.id })[0].status).toBe('pending');

    // Succeeds when allowOverdraft = true
    const approved = approveLeaveRequest(db, req.id, 'overwrite', true);
    expect(approved.status).toBe('approved');
    expect(listAnnualLeaveBalances(db, 2026)[0].remainingDays).toBe(-1);

    // Lock period -> cancel MUST be blocked
    lockOfficePeriod(db, '2026-11');
    expect(() => cancelLeaveRequest(db, req.id)).toThrow();
    expect(getOfficeAttendanceMonth(db, '2026-11')).toHaveLength(3);

    // Unlock period -> cancel succeeds and cleans linked attendance cells
    unlockOfficePeriod(db, '2026-11');
    const cancelled = cancelLeaveRequest(db, req.id);
    expect(cancelled.status).toBe('cancelled');
    expect(getOfficeAttendanceMonth(db, '2026-11').filter((r) => r.code !== null)).toHaveLength(0);
    expect(listAnnualLeaveBalances(db, 2026)[0].usedDays).toBe(0);

    // Reject flow
    const pending2 = createLeaveRequest(db, {
      employeeId: emp.id,
      leaveType: 'annual',
      otherRegimePaid: false,
      startDate: '2026-11-05',
      endDate: '2026-11-05',
      session: 'morning',
      reason: 'Thử từ chối',
    });
    expect(pending2.totalDays).toBe(0.5);
    expect(rejectLeaveRequest(db, pending2.id).status).toBe('rejected');
    db.close();
  });

  it('test_unlock_office_period_preserves_frozen_snapshot_rates', () => {
    const db = createTempAppDb();
    saveSettings(db, { workSchedule: 'mon_fri', roundingStep: 1 });

    const allowances: OfficeAllowance[] = [
      { name: 'Ăn trưa', amount: 1_000_000, calcBasis: 'work_days' },
    ];
    const emp = saveOfficeEmployee(
      db,
      makeEmployeeInput({
        baseSalary: 10_000_000,
        insuranceEnabled: false,
        kpiBaseAmount: 0,
      }),
      allowances,
    );

    const period = getOrCreatePayrollPeriod(db, '2026-11');
    expect(period.officeStatus).toBe('draft');
    // Update standard days to 20 for clean math
    updateOfficeStandardDays(db, '2026-11', 20);

    // Fill 10 working days manually as 'X'
    const dates = [
      '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06',
      '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13',
    ];
    upsertOfficeAttendanceCells(
      db,
      '2026-11',
      dates.map((d) => ({
        employeeId: emp.id,
        workDate: d,
        code: 'X',
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        leaveRequestId: null,
        note: '',
      })),
    );

    // Lock 2026-11 at baseSalary = 10,000,000
    const locked = lockOfficePeriod(db, '2026-11');
    expect(locked.officeStatus).toBe('locked');
    expect(locked.lockedAt).toBeTruthy();

    let sheet = getOfficePayrollSheet(db, '2026-11');
    expect(sheet).toHaveLength(1);
    expect(sheet[0].isFromSnapshot).toBe(true);
    expect(sheet[0].employee.baseSalary).toBe(10_000_000);
    // 10/20 * 10,000,000 = 5,000,000 base + 10/20 * 1,000,000 = 500,000 allowance
    expect(sheet[0].result.basePay).toBe(5_000_000);
    expect(sheet[0].result.totalAllowances).toBe(500_000);
    expect(sheet[0].result.netPay).toBe(5_500_000);

    // Change employee master salary to 12,000,000 and allowance to 2,000,000 for next month
    saveOfficeEmployee(
      db,
      {
        ...makeEmployeeInput({
          baseSalary: 12_000_000,
          insuranceEnabled: false,
          kpiBaseAmount: 0,
        }),
        id: emp.id,
      },
      [{ name: 'Ăn trưa', amount: 2_000_000, calcBasis: 'work_days' }],
    );

    // Locked period MUST still read snapshot (10M / 1M)
    sheet = getOfficePayrollSheet(db, '2026-11');
    expect(sheet[0].employee.baseSalary).toBe(10_000_000);
    expect(sheet[0].result.basePay).toBe(5_000_000);

    // Unlock 2026-11 -> rates_json MUST stay frozen at 10M / 1M!
    const unlocked = unlockOfficePeriod(db, '2026-11');
    expect(unlocked.officeStatus).toBe('draft');

    sheet = getOfficePayrollSheet(db, '2026-11');
    expect(sheet[0].isFromSnapshot).toBe(true);
    expect(sheet[0].employee.baseSalary).toBe(10_000_000);
    expect(sheet[0].result.basePay).toBe(5_000_000);
    expect(sheet[0].result.totalAllowances).toBe(500_000);

    // Fix 1 attendance typo (+1 day = 11 days): must re-compute using FROZEN 10M / 1M
    upsertOfficeAttendanceCells(db, '2026-11', [
      {
        employeeId: emp.id,
        workDate: '2026-11-16',
        code: 'X',
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        leaveRequestId: null,
        note: 'Bổ sung chấm công',
      },
    ]);
    sheet = getOfficePayrollSheet(db, '2026-11');
    expect(sheet[0].employee.baseSalary).toBe(10_000_000);
    expect(sheet[0].result.workDays).toBe(11);
    expect(sheet[0].result.basePay).toBe(5_500_000);
    expect(sheet[0].result.totalAllowances).toBe(550_000);

    // Explicit refreshOfficePeriodRates updates to master 12M / 2M
    refreshOfficePeriodRates(db, '2026-11');
    sheet = getOfficePayrollSheet(db, '2026-11');
    expect(sheet[0].isFromSnapshot).toBe(false);
    expect(sheet[0].employee.baseSalary).toBe(12_000_000);
    // 11/20 * 12,000,000 = 6,600,000 base + 11/20 * 2,000,000 = 1,100,000 allowance
    expect(sheet[0].result.basePay).toBe(6_600_000);
    expect(sheet[0].result.totalAllowances).toBe(1_100_000);
    expect(sheet[0].result.netPay).toBe(7_700_000);

    // Also test payroll input & advance integration
    saveOfficePayrollInput(db, {
      employeeId: emp.id,
      month: '2026-11',
      kpiPercent: 0,
      kpiManualAmount: 300_000,
      otherBonus: 200_000,
      personalIncomeTax: 100_000,
      otherDeduction: 50_000,
      note: 'Điều chỉnh',
    });
    createAdvance(db, {
      scope: 'office',
      employeeId: emp.id,
      workerId: null,
      projectId: null,
      periodMonth: '2026-11',
      advanceDate: '2026-11-15',
      amount: 1_000_000,
      method: 'bank_transfer',
    });
    sheet = getOfficePayrollSheet(db, '2026-11');
    expect(sheet[0].result.kpiBonus).toBe(300_000);
    expect(sheet[0].result.otherBonus).toBe(200_000);
    expect(sheet[0].result.totalAdvance).toBe(1_000_000);
    expect(sheet[0].result.netPay).toBe(7_700_000 + 300_000 + 200_000 - 100_000 - 50_000 - 1_000_000);
    db.close();
  });

  it('supports fill defaults, apply holiday, lock enforcement, and soft-deactivation on historical employee', () => {
    const db = createTempAppDb();
    saveSettings(db, { workSchedule: 'mon_fri' });

    const emp1 = saveOfficeEmployee(db, makeEmployeeInput({ employeeCode: 'NV001' }), []);
    const emp2 = saveOfficeEmployee(
      db,
      makeEmployeeInput({ employeeCode: 'NV002', fullName: 'Trần Văn Bình' }),
      [],
    );

    // Pre-mark 2026-11-02 as P for emp1
    upsertOfficeAttendanceCells(db, '2026-11', [
      {
        employeeId: emp1.id,
        workDate: '2026-11-02',
        code: 'P',
        otNormal: 0,
        otWeekend: 0,
        otHoliday: 0,
        leaveRequestId: null,
        note: '',
      },
    ]);

    const filled = fillOfficeAttendanceDefaults(db, '2026-11', 'mon_fri');
    // Nov 2026 has 21 Mon-Fri days * 2 = 42, minus 1 pre-filled P = 41
    expect(filled.updated).toBe(41);

    const emp1Nov2 = getOfficeAttendanceMonth(db, '2026-11').find(
      (r) => r.employeeId === emp1.id && r.workDate === '2026-11-02',
    );
    expect(emp1Nov2?.code).toBe('P');

    const holidayRes = applyOfficeHoliday(db, '2026-11', '2026-11-03');
    expect(holidayRes.updated).toBe(2);
    const nov3Rows = getOfficeAttendanceMonth(db, '2026-11').filter((r) => r.workDate === '2026-11-03');
    expect(nov3Rows.every((r) => r.code === 'L')).toBe(true);

    // Create an advance for emp1 -> deleteOrDeactivate must soft-deactivate instead of failing FK RESTRICT
    createAdvance(db, {
      scope: 'office',
      employeeId: emp1.id,
      workerId: null,
      projectId: null,
      periodMonth: '2026-11',
      advanceDate: '2026-11-10',
      amount: 500_000,
      method: 'cash',
    });
    const res1 = deleteOrDeactivateOfficeEmployee(db, emp1.id);
    expect(res1).toEqual({ ok: true, action: 'deactivated' });
    expect(listOfficeEmployees(db, { status: 'inactive' }).map((e) => e.id)).toEqual([emp1.id]);

    // emp2 has no historical advances/snapshots -> hard delete succeeds
    const res2 = deleteOrDeactivateOfficeEmployee(db, emp2.id);
    expect(res2).toEqual({ ok: true, action: 'deleted' });
    expect(listOfficeEmployees(db).map((e) => e.id)).toEqual([emp1.id]);

    // Lock period -> mutations must throw
    lockOfficePeriod(db, '2026-11');
    expect(() => updateOfficeStandardDays(db, '2026-11', 25)).toThrow();
    expect(() =>
      upsertOfficeAttendanceCells(db, '2026-11', [
        {
          employeeId: emp1.id,
          workDate: '2026-11-04',
          code: 'KL',
          otNormal: 0,
          otWeekend: 0,
          otHoliday: 0,
          leaveRequestId: null,
          note: '',
        },
      ]),
    ).toThrow();
    expect(() => fillOfficeAttendanceDefaults(db, '2026-11', 'mon_fri')).toThrow();
    expect(() => applyOfficeHoliday(db, '2026-11', '2026-11-04')).toThrow();
    expect(() =>
      saveOfficePayrollInput(db, {
        employeeId: emp1.id,
        month: '2026-11',
        kpiPercent: 100,
        kpiManualAmount: null,
        otherBonus: 0,
        personalIncomeTax: 0,
        otherDeduction: 0,
        note: '',
      }),
    ).toThrow();
    db.close();
  });

  it('locked empty period never leaks newly added live employees', () => {
    const db = createTempAppDb();
    saveSettings(db, { workSchedule: 'mon_fri' });

    const locked = lockOfficePeriod(db, '2026-10');
    expect(locked.officeStatus).toBe('locked');
    expect(getOfficePayrollSheet(db, '2026-10')).toEqual([]);

    // Add an active employee after locking the empty month
    saveOfficeEmployee(db, makeEmployeeInput({ employeeCode: 'NV099', fullName: 'Nhân viên mới' }), []);

    // Locked empty month MUST still return []
    expect(getOfficePayrollSheet(db, '2026-10')).toEqual([]);
    db.close();
  });

  it('updateOfficeStandardDays throws when unlocked period still holds frozen snapshots until refreshed', () => {
    const db = createTempAppDb();
    saveSettings(db, { workSchedule: 'mon_fri' });

    saveOfficeEmployee(db, makeEmployeeInput({ employeeCode: 'NV001', baseSalary: 10_000_000 }), []);
    updateOfficeStandardDays(db, '2026-11', 20);
    lockOfficePeriod(db, '2026-11');
    unlockOfficePeriod(db, '2026-11');

    // Must throw because frozen snapshots still exist for 2026-11
    expect(() => updateOfficeStandardDays(db, '2026-11', 22)).toThrow(
      /Cập nhật lại đơn giá từ hồ sơ hiện tại/,
    );
    expect(getOrCreatePayrollPeriod(db, '2026-11').officeStandardDays).toBe(20);

    // After explicit refresh, updating standard days succeeds
    refreshOfficePeriodRates(db, '2026-11');
    const updated = updateOfficeStandardDays(db, '2026-11', 22);
    expect(updated.officeStandardDays).toBe(22);
    db.close();
  });
});
