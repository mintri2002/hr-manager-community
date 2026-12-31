import type { WorkSchedule } from './types';

function parseIsoDateUtc(dateIso: string): Date {
  const datePart = dateIso.slice(0, 10);
  const [yearStr, monthStr, dayStr] = datePart.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  return new Date(Date.UTC(year, month - 1, day));
}

function toIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isWorkingDay(dateIso: string, schedule: WorkSchedule): boolean {
  const date = parseIsoDateUtc(dateIso);
  const dayOfWeek = date.getUTCDay(); // 0 = Sun, 6 = Sat
  if (dayOfWeek === 0) return false;
  if (dayOfWeek === 6) return schedule === 'mon_sat';
  return true;
}

export function listMonthDates(month: string): string[] {
  const [yearStr, monthStr] = month.split('-');
  const year = Number(yearStr);
  const monthNum = Number(monthStr);
  if (!Number.isFinite(year) || !Number.isFinite(monthNum) || monthNum < 1 || monthNum > 12) {
    return [];
  }
  const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const prefix = `${year}-${String(monthNum).padStart(2, '0')}`;
  const dates: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    dates.push(`${prefix}-${String(d).padStart(2, '0')}`);
  }
  return dates;
}

export function countWorkingDaysInMonth(month: string, schedule: WorkSchedule): number {
  return listMonthDates(month).filter((d) => isWorkingDay(d, schedule)).length;
}

export function countWorkingDaysInRange(
  startIso: string,
  endIso: string,
  schedule: WorkSchedule,
): string[] {
  const start = parseIsoDateUtc(startIso);
  const end = parseIsoDateUtc(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return [];
  }
  const result: string[] = [];
  const cursor = new Date(start.getTime());
  while (cursor <= end) {
    const iso = toIsoDateUtc(cursor);
    if (isWorkingDay(iso, schedule)) {
      result.push(iso);
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

export function formatDateVi(dateIso: string): string {
  if (!dateIso) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateIso);
  if (!match) return dateIso;
  const [, year, month, day] = match;
  return `${day}/${month}/${year}`;
}
