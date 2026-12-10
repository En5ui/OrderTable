import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';

export interface SqliteDatabaseWrapper {
  db: Database;
  dbPath: string;
  save(): void;
  close(): void;
  run(sql: string, params?: SqlValue[]): void;
  all<T = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): T[];
  get<T = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): T | undefined;
  lastInsertRowId(): number;
}

const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS trackers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  booking_url TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'unknown',
  is_active INTEGER NOT NULL DEFAULT 0,
  email_notify INTEGER NOT NULL DEFAULT 1,
  booking_mode TEXT NOT NULL DEFAULT 'assisted',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tracker_branches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tracker_id INTEGER NOT NULL,
  branch_name TEXT NOT NULL,
  is_selected INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT NOT NULL,
  FOREIGN KEY (tracker_id) REFERENCES trackers(id) ON DELETE CASCADE,
  UNIQUE (tracker_id, branch_name)
);

CREATE TABLE IF NOT EXISTS tracker_dates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tracker_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  FOREIGN KEY (tracker_id) REFERENCES trackers(id) ON DELETE CASCADE,
  UNIQUE (tracker_id, date)
);

CREATE TABLE IF NOT EXISTS tracker_settings (
  tracker_id INTEGER PRIMARY KEY,
  meal_periods TEXT NOT NULL DEFAULT '[]',
  party_size INTEGER NOT NULL DEFAULT 2,
  FOREIGN KEY (tracker_id) REFERENCES trackers(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS check_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tracker_id INTEGER NOT NULL,
  branch_name TEXT NOT NULL,
  date TEXT NOT NULL,
  meal_period TEXT NOT NULL,
  party_size INTEGER NOT NULL,
  status TEXT NOT NULL,
  slots TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  checked_at TEXT NOT NULL,
  FOREIGN KEY (tracker_id) REFERENCES trackers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_check_runs_tracker_checked_at
  ON check_runs (tracker_id, checked_at DESC);

CREATE TABLE IF NOT EXISTS found_slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tracker_id INTEGER NOT NULL,
  branch_name TEXT NOT NULL,
  date TEXT NOT NULL,
  meal_period TEXT NOT NULL,
  slot_time TEXT NOT NULL,
  party_size INTEGER NOT NULL,
  notified_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (tracker_id) REFERENCES trackers(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_found_slots_unique
  ON found_slots (tracker_id, branch_name, date, meal_period, slot_time);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export async function openDatabase(dbPath: string): Promise<SqliteDatabaseWrapper> {
  const SQL = await initSqlJs();
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  let db: Database;
  if (fs.existsSync(dbPath)) {
    const fileBuffer = fs.readFileSync(dbPath);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.exec(SCHEMA_SQL);

  const save = () => {
    const data = db.export();
    const tmpPath = `${dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, dbPath);
  };

  // Ensure initial database file exists on disk
  save();

  const wrapper: SqliteDatabaseWrapper = {
    db,
    dbPath,
    save,
    close() {
      save();
      db.close();
    },
    run(sql: string, params: SqlValue[] = []) {
      db.run(sql, params);
    },
    all<T = Record<string, SqlValue>>(sql: string, params: SqlValue[] = []): T[] {
      const stmt = db.prepare(sql);
      try {
        stmt.bind(params);
        const rows: T[] = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as T);
        }
        return rows;
      } finally {
        stmt.free();
      }
    },
    get<T = Record<string, SqlValue>>(sql: string, params: SqlValue[] = []): T | undefined {
      const rows = wrapper.all<T>(sql, params);
      return rows[0];
    },
    lastInsertRowId(): number {
      const row = wrapper.get<{ id: number }>('SELECT last_insert_rowid() AS id');
      return Number(row?.id ?? 0);
    },
  };

  return wrapper;
}
