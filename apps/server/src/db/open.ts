import { mkdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { DEFAULT_SETTINGS } from "@storyboard/shared";
import Database from "better-sqlite3";
import { insertModel } from "../repositories/models.ts";
import { migrations } from "./migrations.ts";
import { SEED_CHARACTERS, SEED_MODEL } from "./seed.ts";

export type Db = Database.Database;

export function openDb(file: string): Db {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });

  const db = new Database(file);

  try {
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");

    migrate(db);
    seed(db);

    return db;
  } catch (error) {
    // An open connection would keep the file locked on Windows.
    db.close();
    throw error;
  }
}

const SHORT_LOCK_WAIT_MS = 500;
const RETRY_DELAY_MS = 5_000;

export interface RetryOptions {
  signal: AbortSignal;
  /** Called before every pause, for the log. */
  onRetry: (error: unknown) => void;
  retryDelayMs?: number;
}

/**
 * For results that took long to get. Repeats the write while the database is unavailable;
 * throws any other error at once, because it would only repeat itself, and throws when aborted.
 */
export async function writeWhenAvailable<T>(
  db: Db,
  write: () => T,
  { signal, onRetry, retryDelayMs = RETRY_DELAY_MS }: RetryOptions,
): Promise<T> {
  for (;;) {
    signal.throwIfAborted();

    try {
      return withShortLockWait(db, write);
    } catch (error) {
      if (!isUnavailable(error)) throw error;
      onRetry(error);
    }

    await sleep(retryDelayMs, undefined, { signal });
  }
}

/** Locked by another program, disk full or a disk error: the same write may work later. */
export function isUnavailable(error: unknown): boolean {
  return (
    error instanceof Database.SqliteError && /^SQLITE_(BUSY|LOCKED|FULL|IOERR)/.test(error.code)
  );
}

/**
 * Waiting for a lock held by another program blocks the whole server. Only for writes that
 * are tried again later: a short wait for the others would lose a result on a brief lock.
 */
export function withShortLockWait<T>(db: Db, write: () => T): T {
  const usualWaitMs = db.pragma("busy_timeout", { simple: true }) as number;
  db.pragma(`busy_timeout = ${SHORT_LOCK_WAIT_MS}`);

  try {
    return write();
  } finally {
    db.pragma(`busy_timeout = ${usualWaitMs}`);
  }
}

function migrate(db: Db): void {
  const applied = db.pragma("user_version", { simple: true }) as number;
  if (applied > migrations.length) {
    throw new Error(`The database was created by a newer app version (schema ${applied}).`);
  }
  db.transaction(() => {
    for (const sql of migrations.slice(applied)) db.exec(sql);
    db.pragma(`user_version = ${migrations.length}`);
  })();
}

function seed(db: Db): void {
  const insertCharacter = db.prepare(
    "INSERT OR IGNORE INTO characters (id, name, look, outfit) VALUES (@id, @name, @look, @outfit)",
  );
  db.transaction(() => {
    const { changes } = db
      .prepare("INSERT OR IGNORE INTO settings (id, value) VALUES (1, ?)")
      .run(JSON.stringify(DEFAULT_SETTINGS));
    // Only once: the user may delete this model later.
    if (changes === 1) insertModel(db, { ...SEED_MODEL, createdAt: new Date().toISOString() });

    for (const character of SEED_CHARACTERS) insertCharacter.run(character);
  })();
}
