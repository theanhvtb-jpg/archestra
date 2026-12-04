import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { RunSummary, StudioEvent } from "../shared/types.js";

export const DATA_DIR = path.resolve(process.env.STUDIO_DATA_DIR ?? "data");
mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, "studio.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    brief TEXT NOT NULL,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,          -- running | done | error | interrupted
    created_at INTEGER NOT NULL,
    finished_at INTEGER,
    final TEXT,
    drive_link TEXT
  );
  CREATE TABLE IF NOT EXISTS events (
    run_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (run_id, seq)
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

// Các lần chạy dang dở khi server tắt sẽ không chạy tiếp được.
db.prepare("UPDATE runs SET status = 'interrupted' WHERE status = 'running'").run();

export function createRun(id: string, brief: string, mode: string) {
  db.prepare("INSERT INTO runs (id, brief, mode, status, created_at) VALUES (?, ?, ?, 'running', ?)").run(
    id,
    brief,
    mode,
    Date.now(),
  );
}

export function appendEvent(runId: string, seq: number, event: StudioEvent) {
  db.prepare("INSERT INTO events (run_id, seq, json) VALUES (?, ?, ?)").run(runId, seq, JSON.stringify(event));
}

export function finishRun(id: string, status: "done" | "error", final: string | null) {
  db.prepare("UPDATE runs SET status = ?, finished_at = ?, final = ? WHERE id = ?").run(status, Date.now(), final, id);
}

export function setDriveLink(id: string, link: string) {
  db.prepare("UPDATE runs SET drive_link = ? WHERE id = ?").run(link, id);
}

export function listRuns(limit = 50): RunSummary[] {
  return db
    .prepare(
      "SELECT id, brief, mode, status, created_at AS createdAt, finished_at AS finishedAt, drive_link AS driveLink FROM runs ORDER BY created_at DESC LIMIT ?",
    )
    .all(limit) as unknown as RunSummary[];
}

export function getRun(id: string): (RunSummary & { final: string | null }) | undefined {
  return db
    .prepare(
      "SELECT id, brief, mode, status, created_at AS createdAt, finished_at AS finishedAt, drive_link AS driveLink, final FROM runs WHERE id = ?",
    )
    .get(id) as unknown as (RunSummary & { final: string | null }) | undefined;
}

export function getEvents(runId: string): StudioEvent[] {
  return (db.prepare("SELECT json FROM events WHERE run_id = ? ORDER BY seq").all(runId) as { json: string }[]).map(
    (r) => JSON.parse(r.json) as StudioEvent,
  );
}

export function deleteRun(id: string) {
  db.prepare("DELETE FROM events WHERE run_id = ?").run(id);
  db.prepare("DELETE FROM runs WHERE id = ?").run(id);
}

export function getSetting(key: string): string | undefined {
  return (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;
}

export function setSetting(key: string, value: string | null) {
  if (value === null) db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  else db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
