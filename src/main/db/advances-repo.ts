import type {
  AdvanceMethod,
  AdvanceScope,
  AdvanceStatus,
  SalaryAdvance,
} from '../../shared/types';
import type { AppDatabase } from './database';

export interface AdvanceFilter {
  month?: string;
  scope?: AdvanceScope | 'all';
  projectId?: number;
  employeeId?: number;
  workerId?: number;
  status?: AdvanceStatus | 'all';
  search?: string;
}

export interface CreateAdvanceInput {
  scope: AdvanceScope;
  employeeId: number | null;
  workerId: number | null;
  projectId: number | null;
  periodMonth: string; // YYYY-MM
  advanceDate: string; // YYYY-MM-DD
  amount: number;
  method: AdvanceMethod;
  note?: string;
}

interface AdvanceJoinedRow {
  id: number;
  scope: AdvanceScope;
  employee_id: number | null;
  worker_id: number | null;
  project_id: number | null;
  period_month: string;
  advance_date: string;
  amount: number;
  method: AdvanceMethod;
  status: AdvanceStatus;
  note: string;
  created_at: string;
  updated_at: string;
  person_code: string | null;
  person_name: string | null;
  project_name: string | null;
}

const SELECT_ADVANCE_SQL = `
  SELECT
    sa.id,
    sa.scope,
    sa.employee_id,
    sa.worker_id,
    sa.project_id,
    sa.period_month,
    sa.advance_date,
    sa.amount,
    sa.method,
    sa.status,
    sa.note,
    sa.created_at,
    sa.updated_at,
    CASE WHEN sa.scope = 'office' THEN oe.employee_code ELSE ow.worker_code END AS person_code,
    CASE WHEN sa.scope = 'office' THEN oe.full_name ELSE ow.full_name END AS person_name,
    p.name AS project_name
  FROM salary_advances sa
  LEFT JOIN office_employees oe ON oe.id = sa.employee_id
  LEFT JOIN outsourced_workers ow ON ow.id = sa.worker_id
  LEFT JOIN projects p ON p.id = sa.project_id
`;

function mapAdvanceRow(row: AdvanceJoinedRow): SalaryAdvance {
  return {
    id: row.id,
    scope: row.scope,
    employeeId: row.employee_id,
    workerId: row.worker_id,
    projectId: row.project_id,
    personCode: row.person_code ?? undefined,
    personName: row.person_name ?? undefined,
    projectName: row.project_name ?? undefined,
    periodMonth: row.period_month,
    advanceDate: row.advance_date,
    amount: row.amount,
    method: row.method,
    status: row.status,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getAdvanceById(db: AppDatabase, id: number): SalaryAdvance | null {
  const row = db
    .getRawDb()
    .prepare(`${SELECT_ADVANCE_SQL} WHERE sa.id = ?`)
    .get(id) as AdvanceJoinedRow | undefined;
  return row ? mapAdvanceRow(row) : null;
}

function assertPeriodUnlocked(
  db: AppDatabase,
  scope: AdvanceScope,
  periodMonth: string,
  projectId: number | null,
): void {
  const raw = db.getRawDb();
  if (scope === 'office') {
    const row = raw
      .prepare('SELECT office_status FROM payroll_periods WHERE month = ?')
      .get(periodMonth) as { office_status: string } | undefined;
    if (row?.office_status === 'locked') {
      throw new Error(
        `Kỳ lương văn phòng tháng ${periodMonth} đã chốt, không thể thêm hoặc hủy phiếu tạm ứng.`,
      );
    }
    return;
  }

  if (projectId == null) {
    throw new Error('Phiếu tạm ứng lao động cung ứng bắt buộc phải chọn dự án.');
  }
  const row = raw
    .prepare('SELECT status FROM project_period_states WHERE project_id = ? AND month = ?')
    .get(projectId, periodMonth) as { status: string } | undefined;
  if (row?.status === 'locked') {
    throw new Error(
      `Kỳ lương dự án tháng ${periodMonth} đã chốt, không thể thêm hoặc hủy phiếu tạm ứng.`,
    );
  }
}

function validateAdvanceInput(input: CreateAdvanceInput): void {
  if (!/^\d{4}-\d{2}$/.test(input.periodMonth)) {
    throw new Error(`Kỳ lương không hợp lệ (${input.periodMonth}). Định dạng đúng là YYYY-MM.`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.advanceDate)) {
    throw new Error(`Ngày tạm ứng không hợp lệ (${input.advanceDate}). Định dạng đúng là YYYY-MM-DD.`);
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('Số tiền tạm ứng phải lớn hơn 0.');
  }
  if (input.scope === 'office' && input.employeeId == null) {
    throw new Error('Phiếu tạm ứng khối văn phòng bắt buộc phải chọn nhân viên.');
  }
  if (input.scope === 'outsourced') {
    if (input.workerId == null) {
      throw new Error('Phiếu tạm ứng lao động cung ứng bắt buộc phải chọn công nhân.');
    }
    if (input.projectId == null) {
      throw new Error('Phiếu tạm ứng lao động cung ứng bắt buộc phải chọn dự án.');
    }
  }
}

function insertAdvanceInternal(db: AppDatabase, input: CreateAdvanceInput): SalaryAdvance {
  validateAdvanceInput(input);
  assertPeriodUnlocked(db, input.scope, input.periodMonth, input.projectId);

  const now = new Date().toISOString();
  const employeeId = input.scope === 'office' ? input.employeeId : null;
  const workerId = input.scope === 'outsourced' ? input.workerId : null;
  const projectId = input.scope === 'outsourced' ? input.projectId : null;

  const result = db
    .getRawDb()
    .prepare(
      `INSERT INTO salary_advances (
        scope, employee_id, worker_id, project_id,
        period_month, advance_date, amount, method, status, note,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)`,
    )
    .run(
      input.scope,
      employeeId,
      workerId,
      projectId,
      input.periodMonth,
      input.advanceDate,
      input.amount,
      input.method,
      input.note ?? '',
      now,
      now,
    );

  db.markDirty();
  const created = getAdvanceById(db, Number(result.lastInsertRowid));
  if (!created) {
    throw new Error('Không thể đọc lại phiếu tạm ứng vừa tạo.');
  }
  return created;
}

export function listAdvances(db: AppDatabase, filter: AdvanceFilter = {}): SalaryAdvance[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filter.month) {
    conditions.push('sa.period_month = ?');
    params.push(filter.month);
  }
  if (filter.scope && filter.scope !== 'all') {
    conditions.push('sa.scope = ?');
    params.push(filter.scope);
  }
  if (filter.projectId != null) {
    conditions.push('sa.project_id = ?');
    params.push(filter.projectId);
  }
  if (filter.employeeId != null) {
    conditions.push('sa.employee_id = ?');
    params.push(filter.employeeId);
  }
  if (filter.workerId != null) {
    conditions.push('sa.worker_id = ?');
    params.push(filter.workerId);
  }
  if (filter.status && filter.status !== 'all') {
    conditions.push('sa.status = ?');
    params.push(filter.status);
  }
  if (filter.search && filter.search.trim().length > 0) {
    const like = `%${filter.search.trim()}%`;
    conditions.push(
      '(oe.full_name LIKE ? OR oe.employee_code LIKE ? OR ow.full_name LIKE ? OR ow.worker_code LIKE ? OR p.name LIKE ? OR sa.note LIKE ?)',
    );
    params.push(like, like, like, like, like, like);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .getRawDb()
    .prepare(`${SELECT_ADVANCE_SQL} ${whereClause} ORDER BY sa.advance_date DESC, sa.id DESC`)
    .all(...params) as unknown as AdvanceJoinedRow[];

  return rows.map(mapAdvanceRow);
}

export function createAdvance(db: AppDatabase, input: CreateAdvanceInput): SalaryAdvance {
  return db.transaction(() => insertAdvanceInternal(db, input));
}

export function createBatchAdvances(
  db: AppDatabase,
  inputs: CreateAdvanceInput[],
): SalaryAdvance[] {
  if (inputs.length === 0) {
    return [];
  }
  return db.transaction(() => inputs.map((item) => insertAdvanceInternal(db, item)));
}

export function cancelAdvance(db: AppDatabase, id: number): SalaryAdvance {
  return db.transaction(() => {
    const existing = getAdvanceById(db, id);
    if (!existing) {
      throw new Error(`Không tìm thấy phiếu tạm ứng #${id}.`);
    }
    assertPeriodUnlocked(db, existing.scope, existing.periodMonth, existing.projectId);

    if (existing.status === 'cancelled') {
      return existing;
    }

    const now = new Date().toISOString();
    db.getRawDb()
      .prepare(`UPDATE salary_advances SET status = 'cancelled', updated_at = ? WHERE id = ?`)
      .run(now, id);

    db.markDirty();
    const updated = getAdvanceById(db, id);
    if (!updated) {
      throw new Error(`Không thể đọc lại phiếu tạm ứng #${id} sau khi hủy.`);
    }
    return updated;
  });
}

export function sumPaidOfficeAdvances(
  db: AppDatabase,
  month: string,
  employeeId: number,
): number {
  const row = db
    .getRawDb()
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM salary_advances
       WHERE scope = 'office'
         AND status = 'paid'
         AND period_month = ?
         AND employee_id = ?`,
    )
    .get(month, employeeId) as { total: number } | undefined;
  return row?.total ?? 0;
}

export function sumPaidOutsourcedAdvances(
  db: AppDatabase,
  month: string,
  workerId: number,
  projectId: number,
): number {
  const row = db
    .getRawDb()
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM salary_advances
       WHERE scope = 'outsourced'
         AND status = 'paid'
         AND period_month = ?
         AND worker_id = ?
         AND project_id = ?`,
    )
    .get(month, workerId, projectId) as { total: number } | undefined;
  return row?.total ?? 0;
}
