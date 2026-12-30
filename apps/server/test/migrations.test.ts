import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_SETTINGS } from "@storyboard/shared";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrations } from "../src/db/migrations.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { getBreakdownModels, listModels } from "../src/repositories/models.ts";
import { getSettings } from "../src/repositories/settings.ts";

const VERSION_BEFORE_ERROR_CODES = 3;
const VERSION_BEFORE_MODELS = 6;
const OLD_MODEL = "gemini-old";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "storyboard-migrations-"));
  file = path.join(dir, "test.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Until models became records, the settings held the name itself. */
function oldSettings(llmModel: string) {
  const { llmModelId: _model, reserveLlmModelId: _reserve, ...rest } = DEFAULT_SETTINGS;
  return { ...rest, wordsPerSecond: 3, llmModel };
}

function writeDatabaseBeforeErrorCodes(): void {
  const db = new Database(file);
  for (const sql of migrations.slice(0, VERSION_BEFORE_ERROR_CODES)) db.exec(sql);
  db.pragma(`user_version = ${VERSION_BEFORE_ERROR_CODES}`);

  db.prepare("INSERT INTO settings (id, value) VALUES (1, ?)").run(
    JSON.stringify(oldSettings(OLD_MODEL)),
  );
  db.exec(`
    INSERT INTO scenes (id, title, source_text, breakdown_status, breakdown_error, created_at) VALUES
      ('ready', 't', 'x', 'ready', NULL, '2026-01-01T00:00:00Z'),
      ('failed', 't', 'x', 'failed', 'old reason', '2026-01-02T00:00:00Z');

    INSERT INTO shots (id, scene_id, n, duration, characters, action, location, time_of_day, outfits) VALUES
      ('shot-1', 'ready', 1, 3, '["maya"]', 'a', 'l', 'd', '{"maya":"red dress"}'),
      ('shot-2', 'ready', 2, 4, '[]', 'b', 'l', 'd', '{}');

    INSERT INTO takes (id, shot_id, shot_version, status, prompt, seed, error, created_at) VALUES
      ('take-1', 'shot-1', 1, 'done', 'p', 's1', NULL, '2026-01-01T00:00:00Z'),
      ('take-2', 'shot-2', 1, 'error', 'p', 's2', 'old reason', '2026-01-01T00:00:00Z');

    UPDATE shots SET approved_take_id = 'take-1' WHERE id = 'shot-1';
  `);
  db.close();
}

const rows = (db: Db, table: string) =>
  db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Record<string, unknown>[];

describe("upgrading an old database", () => {
  it("keeps every scene, shot and take, and the order of the queue", () => {
    writeDatabaseBeforeErrorCodes();
    const old = new Database(file);
    const before = { scenes: rows(old, "scenes"), shots: rows(old, "shots"), takes: rows(old, "takes") };
    old.close();

    const db = openDb(file);
    const after = { scenes: rows(db, "scenes"), shots: rows(db, "shots"), takes: rows(db, "takes") };
    const version = db.pragma("user_version", { simple: true });
    db.close();

    expect(version).toBe(migrations.length);
    expect(after).toEqual({
      scenes: before.scenes.map((row) => ({
        ...row,
        breakdown_error_code: null,
        breakdown_started_at: null,
        breakdown_model: null,
      })),
      shots: before.shots,
      takes: before.takes.map((row) => ({ ...row, error_code: null, queue_position: row.seq })),
    });
  });

  it.each([
    ["gemini-old", "gemini-old", "gemini-old"],
    ["models/gemini-old", "gemini-old", "gemini-old"],
    ["gemini-3.8-flash", "gemini-3.8-flash", "Gemini 3.8 Flash"],
  ])("makes the model in use the first record and selects it: %s", (used, name, title) => {
    const old = new Database(file);
    for (const sql of migrations.slice(0, VERSION_BEFORE_MODELS)) old.exec(sql);
    old.pragma(`user_version = ${VERSION_BEFORE_MODELS}`);
    old.prepare("INSERT INTO settings (id, value) VALUES (1, ?)").run(
      JSON.stringify(oldSettings(used)),
    );
    old.close();

    const db = openDb(file);
    const models = listModels(db);
    const settings = getSettings(db);
    const selected = getBreakdownModels(db).main.name;
    db.close();

    expect(models).toEqual([{ id: "default", title, name, createdAt: expect.any(String) }]);
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, wordsPerSecond: 3 });
    expect(selected).toBe(name);
  });

  it("is refused when the database comes from a newer app version, and stays as it was", () => {
    const newer = migrations.length + 1;
    const old = new Database(file);
    old.pragma(`user_version = ${newer}`);
    old.close();

    expect(() => openDb(file)).toThrow(`newer app version (schema ${newer})`);

    const untouched = new Database(file);
    expect(untouched.pragma("user_version", { simple: true })).toBe(newer);
    expect(untouched.prepare("SELECT name FROM sqlite_master").all()).toEqual([]);
    untouched.close();
  });

  it("is not applied twice", () => {
    writeDatabaseBeforeErrorCodes();
    openDb(file).close();

    expect(() => openDb(file).close()).not.toThrow();
  });
});
