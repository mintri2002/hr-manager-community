import type { DatabaseSync } from 'node:sqlite';

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema_21_tables',
    sql: `
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payroll_periods (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        month TEXT NOT NULL UNIQUE,
        office_standard_days REAL NOT NULL DEFAULT 26,
        office_status TEXT NOT NULL DEFAULT 'draft' CHECK (office_status IN ('draft', 'locked')),
        locked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS office_employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_code TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        department TEXT NOT NULL DEFAULT '',
        position TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        citizen_id TEXT NOT NULL DEFAULT '',
        bank_account TEXT NOT NULL DEFAULT '',
        bank_name TEXT NOT NULL DEFAULT '',
        start_date TEXT NOT NULL DEFAULT '',
        end_date TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'probation', 'inactive')),
        base_salary REAL NOT NULL DEFAULT 0,
        insurance_salary REAL NOT NULL DEFAULT 0,
        insurance_enabled INTEGER NOT NULL DEFAULT 1,
        bhxh_rate REAL NOT NULL DEFAULT 8,
        bhyt_rate REAL NOT NULL DEFAULT 1.5,
        bhtn_rate REAL NOT NULL DEFAULT 1,
        fixed_deduction REAL NOT NULL DEFAULT 0,
        kpi_mode TEXT NOT NULL DEFAULT 'percent' CHECK (kpi_mode IN ('percent', 'manual')),
        kpi_base_amount REAL NOT NULL DEFAULT 0,
        annual_leave_quota REAL NOT NULL DEFAULT 12,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS office_employee_allowances (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES office_employees(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0,
        calc_basis TEXT NOT NULL DEFAULT 'work_days' CHECK (calc_basis IN ('work_days', 'paid_days', 'fixed')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS leave_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES office_employees(id) ON DELETE CASCADE,
        leave_type TEXT NOT NULL CHECK (leave_type IN ('annual', 'unpaid', 'other_regime')),
        other_regime_paid INTEGER NOT NULL DEFAULT 0,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        session TEXT NOT NULL DEFAULT 'full' CHECK (session IN ('full', 'morning', 'afternoon')),
        total_days REAL NOT NULL DEFAULT 0,
        reason TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS office_attendance_daily (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES office_employees(id) ON DELETE CASCADE,
        work_date TEXT NOT NULL,
        code TEXT CHECK (code IS NULL OR code IN ('X', 'N', 'P', 'P/2', 'L', 'CD', 'KL', 'M')),
        ot_normal REAL NOT NULL DEFAULT 0,
        ot_weekend REAL NOT NULL DEFAULT 0,
        ot_holiday REAL NOT NULL DEFAULT 0,
        leave_request_id INTEGER REFERENCES leave_requests(id) ON DELETE SET NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (employee_id, work_date)
      );

      -- used_days is intentionally omitted: always derived from office_attendance_daily (P = 1, P/2 = 0.5).
      CREATE TABLE IF NOT EXISTS annual_leave_balances (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES office_employees(id) ON DELETE CASCADE,
        year INTEGER NOT NULL,
        carry_over_days REAL NOT NULL DEFAULT 0,
        annual_quota_days REAL NOT NULL DEFAULT 12,
        adjustment_days REAL NOT NULL DEFAULT 0,
        adjustment_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (employee_id, year)
      );

      CREATE TABLE IF NOT EXISTS office_payroll_inputs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES office_employees(id) ON DELETE CASCADE,
        month TEXT NOT NULL,
        kpi_percent REAL NOT NULL DEFAULT 0,
        kpi_manual_amount REAL,
        other_bonus REAL NOT NULL DEFAULT 0,
        personal_income_tax REAL NOT NULL DEFAULT 0,
        other_deduction REAL NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (employee_id, month)
      );

      CREATE TABLE IF NOT EXISTS office_payroll_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES office_employees(id) ON DELETE CASCADE,
        month TEXT NOT NULL,
        input_json TEXT NOT NULL,
        rates_json TEXT NOT NULL,
        result_json TEXT NOT NULL,
        net_pay REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (employee_id, month)
      );

      CREATE TABLE IF NOT EXISTS projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        partner_contact TEXT NOT NULL DEFAULT '',
        default_attendance_mode TEXT NOT NULL DEFAULT 'summary' CHECK (default_attendance_mode IN ('daily', 'summary')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
        partner_column_map_json TEXT,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_rate_configs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
        calc_mode TEXT NOT NULL DEFAULT 'hourly' CHECK (calc_mode IN ('hourly', 'shift')),
        hours_per_shift REAL NOT NULL DEFAULT 8,
        worker_day_rate REAL NOT NULL DEFAULT 0,
        night_mode TEXT NOT NULL DEFAULT 'percent_markup' CHECK (night_mode IN ('fixed_rate', 'percent_markup')),
        worker_night_rate REAL NOT NULL DEFAULT 0,
        night_markup_percent REAL NOT NULL DEFAULT 30,
        night_extra_allowance REAL NOT NULL DEFAULT 0,
        ot_rate_normal REAL NOT NULL DEFAULT 1.5,
        ot_rate_weekend REAL NOT NULL DEFAULT 2.0,
        ot_rate_holiday REAL NOT NULL DEFAULT 3.0,
        partner_day_rate REAL,
        partner_night_rate REAL,
        partner_ot_rate_normal REAL,
        partner_ot_rate_weekend REAL,
        partner_ot_rate_holiday REAL,
        default_deduction REAL NOT NULL DEFAULT 0,
        allowances_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_period_states (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        month TEXT NOT NULL,
        attendance_mode TEXT NOT NULL DEFAULT 'summary' CHECK (attendance_mode IN ('daily', 'summary')),
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'locked')),
        locked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (project_id, month)
      );

      CREATE TABLE IF NOT EXISTS outsourced_workers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        worker_code TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        citizen_id TEXT NOT NULL DEFAULT '',
        bank_account TEXT NOT NULL DEFAULT '',
        bank_name TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'probation', 'inactive')),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS worker_project_assignments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        worker_id INTEGER NOT NULL REFERENCES outsourced_workers(id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        factory_card_code TEXT NOT NULL DEFAULT '',
        start_date TEXT NOT NULL,
        end_date TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
        override_rates_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS outsourced_attendance_daily (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        worker_id INTEGER NOT NULL REFERENCES outsourced_workers(id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        work_date TEXT NOT NULL,
        shift_type TEXT NOT NULL DEFAULT 'day' CHECK (shift_type IN ('day', 'night', 'off')),
        day_qty REAL NOT NULL DEFAULT 0,
        night_qty REAL NOT NULL DEFAULT 0,
        ot_normal REAL NOT NULL DEFAULT 0,
        ot_weekend REAL NOT NULL DEFAULT 0,
        ot_holiday REAL NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (worker_id, project_id, work_date)
      );

      CREATE TABLE IF NOT EXISTS outsourced_attendance_summary (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        worker_id INTEGER NOT NULL REFERENCES outsourced_workers(id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        month TEXT NOT NULL,
        day_qty REAL NOT NULL DEFAULT 0,
        night_qty REAL NOT NULL DEFAULT 0,
        night_shift_count REAL,
        work_days_count REAL,
        ot_normal REAL NOT NULL DEFAULT 0,
        ot_weekend REAL NOT NULL DEFAULT 0,
        ot_holiday REAL NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (worker_id, project_id, month)
      );

      CREATE TABLE IF NOT EXISTS partner_reconciliations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        month TEXT NOT NULL,
        match_key TEXT NOT NULL,
        worker_id INTEGER REFERENCES outsourced_workers(id) ON DELETE SET NULL,
        factory_card_code TEXT NOT NULL DEFAULT '',
        partner_name TEXT NOT NULL DEFAULT '',
        partner_day_qty REAL NOT NULL DEFAULT 0,
        partner_night_qty REAL NOT NULL DEFAULT 0,
        partner_night_shift_count REAL,
        partner_work_days_count REAL,
        partner_ot_normal REAL NOT NULL DEFAULT 0,
        partner_ot_weekend REAL NOT NULL DEFAULT 0,
        partner_ot_holiday REAL NOT NULL DEFAULT 0,
        vb_day_qty REAL NOT NULL DEFAULT 0,
        vb_night_qty REAL NOT NULL DEFAULT 0,
        vb_night_shift_count REAL,
        vb_work_days_count REAL,
        vb_ot_normal REAL NOT NULL DEFAULT 0,
        vb_ot_weekend REAL NOT NULL DEFAULT 0,
        vb_ot_holiday REAL NOT NULL DEFAULT 0,
        match_status TEXT NOT NULL DEFAULT 'matched' CHECK (match_status IN ('matched', 'mismatch', 'only_vb', 'only_partner')),
        resolution TEXT NOT NULL DEFAULT 'use_vb' CHECK (resolution IN ('use_vb', 'use_partner', 'manual')),
        final_day_qty REAL NOT NULL DEFAULT 0,
        final_night_qty REAL NOT NULL DEFAULT 0,
        final_night_shift_count REAL,
        final_work_days_count REAL,
        final_ot_normal REAL NOT NULL DEFAULT 0,
        final_ot_weekend REAL NOT NULL DEFAULT 0,
        final_ot_holiday REAL NOT NULL DEFAULT 0,
        needs_name_confirm INTEGER NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (project_id, month, match_key)
      );

      CREATE TABLE IF NOT EXISTS salary_advances (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scope TEXT NOT NULL CHECK (scope IN ('office', 'outsourced')),
        employee_id INTEGER REFERENCES office_employees(id) ON DELETE RESTRICT,
        worker_id INTEGER REFERENCES outsourced_workers(id) ON DELETE RESTRICT,
        project_id INTEGER REFERENCES projects(id) ON DELETE RESTRICT,
        period_month TEXT NOT NULL,
        advance_date TEXT NOT NULL,
        amount REAL NOT NULL,
        method TEXT NOT NULL DEFAULT 'bank_transfer' CHECK (method IN ('cash', 'bank_transfer')),
        status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'cancelled')),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS outsourced_payroll_inputs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        worker_id INTEGER NOT NULL REFERENCES outsourced_workers(id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        month TEXT NOT NULL,
        other_bonus REAL NOT NULL DEFAULT 0,
        other_deduction REAL NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (worker_id, project_id, month)
      );

      CREATE TABLE IF NOT EXISTS outsourced_payroll_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        worker_id INTEGER NOT NULL REFERENCES outsourced_workers(id) ON DELETE CASCADE,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        month TEXT NOT NULL,
        input_json TEXT NOT NULL,
        rates_json TEXT NOT NULL,
        result_json TEXT NOT NULL,
        net_pay REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (worker_id, project_id, month)
      );

      CREATE TABLE IF NOT EXISTS project_extra_costs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        month TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        amount REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_office_allowances_emp
        ON office_employee_allowances (employee_id);
      CREATE INDEX IF NOT EXISTS idx_office_att_date
        ON office_attendance_daily (work_date);
      CREATE INDEX IF NOT EXISTS idx_office_att_leave
        ON office_attendance_daily (leave_request_id);
      CREATE INDEX IF NOT EXISTS idx_leave_req_emp_status
        ON leave_requests (employee_id, status);
      CREATE INDEX IF NOT EXISTS idx_wpa_project_card
        ON worker_project_assignments (project_id, factory_card_code);
      CREATE INDEX IF NOT EXISTS idx_wpa_worker
        ON worker_project_assignments (worker_id);
      CREATE INDEX IF NOT EXISTS idx_out_att_daily_proj_date
        ON outsourced_attendance_daily (project_id, work_date);
      CREATE INDEX IF NOT EXISTS idx_out_att_summary_proj_month
        ON outsourced_attendance_summary (project_id, month);
      CREATE INDEX IF NOT EXISTS idx_reconciliations_proj_month
        ON partner_reconciliations (project_id, month);
      CREATE INDEX IF NOT EXISTS idx_advances_scope_month
        ON salary_advances (scope, period_month, status);
      CREATE INDEX IF NOT EXISTS idx_advances_office_lookup
        ON salary_advances (employee_id, period_month, status);
      CREATE INDEX IF NOT EXISTS idx_advances_outsourced_lookup
        ON salary_advances (worker_id, project_id, period_month, status);
      CREATE INDEX IF NOT EXISTS idx_extra_costs_proj_month
        ON project_extra_costs (project_id, month);
    `,
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export function runMigrations(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  let currentVersion = row?.user_version ?? 0;

  for (const migration of MIGRATIONS) {
    if (migration.version <= currentVersion) {
      continue;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.sql);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
      currentVersion = migration.version;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}
