import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppSettings } from '../../shared/types';
import { DEFAULT_APP_SETTINGS } from '../../shared/types';
import type { AppDatabase } from './database';

const SETTINGS_KEY = 'app_settings';

export function suggestDefaultBackupDir(): string {
  if (fs.existsSync('D:\\')) {
    return 'D:\\HR_Manager_Backups';
  }
  return path.join(os.homedir(), 'Documents', 'HR_Manager_Backups');
}

function mergeSettings(base: AppSettings, partial: Partial<AppSettings>): AppSettings {
  const merged: AppSettings = {
    ...base,
    ...partial,
    company: {
      ...base.company,
      ...(partial.company ?? {}),
    },
  };
  if (!Number.isFinite(merged.maxBackups) || merged.maxBackups < 1) {
    merged.maxBackups = DEFAULT_APP_SETTINGS.maxBackups;
  } else {
    merged.maxBackups = Math.floor(merged.maxBackups);
  }
  return merged;
}

export function getSettings(db: AppDatabase): AppSettings {
  const raw = db.getRawDb();
  const row = raw
    .prepare('SELECT value_json FROM app_settings WHERE key = ?')
    .get(SETTINGS_KEY) as { value_json: string } | undefined;

  if (!row) {
    return {
      ...DEFAULT_APP_SETTINGS,
      company: { ...DEFAULT_APP_SETTINGS.company },
    };
  }

  try {
    const parsed = JSON.parse(row.value_json) as Partial<AppSettings>;
    return mergeSettings(DEFAULT_APP_SETTINGS, parsed);
  } catch {
    return {
      ...DEFAULT_APP_SETTINGS,
      company: { ...DEFAULT_APP_SETTINGS.company },
    };
  }
}

export function saveSettings(db: AppDatabase, partial: Partial<AppSettings>): AppSettings {
  const current = getSettings(db);
  const next = mergeSettings(current, partial);
  const now = new Date().toISOString();

  db.getRawDb()
    .prepare(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`,
    )
    .run(SETTINGS_KEY, JSON.stringify(next), now);

  db.markDirty();
  return next;
}
