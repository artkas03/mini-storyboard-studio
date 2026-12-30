import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_SETTINGS } from "@storyboard/shared";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { createGeminiClient } from "../src/breakdown/gemini.ts";
import { readConfig } from "../src/config.ts";
import { migrations } from "../src/db/migrations.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { getSettings } from "../src/repositories/settings.ts";
import { noImages } from "./fixtures/generation.ts";

let dir: string;
let file: string;
let db: Db;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "storyboard-"));
  file = path.join(dir, "nested", "test.db");
  db = openDb(file);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const app = (apiKey: string | null = null) =>
  buildApp({
    db,
    llm: createGeminiClient(apiKey),
    llmConfigured: apiKey !== null,
    images: noImages,
    logLevel: "silent",
  });

describe("the Gemini key", () => {
  it("is not required to start", async () => {
    const res = await app().inject("/api/health");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", llm: { configured: false } });
  });

  it("is treated as missing when it is the .env.example placeholder", () => {
    expect(readConfig({ GEMINI_API_KEY: "your_gemini_api_key_here" }).geminiApiKey).toBeNull();
  });

  it("never leaves the server", async () => {
    const res = await app("secret-value").inject("/api/health");
    expect(res.json().llm).toEqual({ configured: true });
    expect(res.body).not.toContain("secret-value");
  });
});

describe("settings", () => {
  it("survive reopening the database", async () => {
    const next = { ...DEFAULT_SETTINGS, maxShotDurationSec: 8 };
    const put = await app().inject({ method: "PUT", url: "/api/settings", payload: next });
    expect(put.statusCode).toBe(200);

    db.close();
    db = openDb(file);
    expect((await app().inject("/api/settings")).json()).toEqual(next);
  });

  it("return 400 with the field name and are not saved when invalid", async () => {
    const res = await app().inject({
      method: "PUT",
      url: "/api/settings",
      payload: { ...DEFAULT_SETTINGS, minShotDurationSec: 7 },
    });
    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json().error.fields)).toEqual(["maxShotDurationSec"]);
    expect((await app().inject("/api/settings")).json()).toEqual(DEFAULT_SETTINGS);
  });
});

describe("database", () => {
  it("reports a corrupted record as 500, not as invalid input", async () => {
    db.prepare("UPDATE settings SET value = ?").run("{}");
    const res = await app().inject("/api/settings");
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe("internal_error");
  });

  it("has the seed characters without duplicates after a restart", async () => {
    db.close();
    db = openDb(file);
    const ids = (await app().inject("/api/characters")).json().map((c: { id: string }) => c.id);
    expect(ids).toEqual(["maya", "claire"]);
  });

  it("upgrades a version 1 database without losing scenes or settings", () => {
    const oldFile = path.join(dir, "old.db");
    const old = new Database(oldFile);
    old.exec(migrations[0]!);
    old.pragma("user_version = 1");
    old.exec(
      "INSERT INTO scenes (id, title, source_text, created_at) VALUES ('s', 't', 'x', '2026-01-01T00:00:00Z')",
    );
    const { llmModelId: _absent, ...oldSettings } = { ...DEFAULT_SETTINGS, maxShotDurationSec: 8 };
    old.prepare("INSERT INTO settings (id, value) VALUES (1, ?)").run(JSON.stringify(oldSettings));
    old.close();

    const upgraded = openDb(oldFile);
    const scenes = upgraded.prepare("SELECT id, archived_at FROM scenes").all();
    const settings = getSettings(upgraded);
    upgraded.close();
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, maxShotDurationSec: 8 });
    expect(scenes).toEqual([{ id: "s", archived_at: null }]);
  });

  it("deletes shots and takes with their scene, even approved ones, and leaves others", () => {
    const at = "2026-01-01T00:00:00Z";
    for (const s of ["a", "b"]) {
      db.prepare(
        "INSERT INTO scenes (id, title, source_text, created_at) VALUES (?, 't', 'x', ?)",
      ).run(s, at);
      db.prepare(
        `INSERT INTO shots (id, scene_id, n, duration, characters, action, location, time_of_day, outfits)
         VALUES (?, ?, 1, 3, '[]', 'a', 'l', 'd', '{}')`,
      ).run(`shot-${s}`, s);
      const addTake = db.prepare(
        `INSERT INTO takes (id, shot_id, shot_version, status, prompt, seed, created_at)
         VALUES (@id, @shot, 1, @status, 'p', @id, @at)`,
      );
      addTake.run({ id: `done-${s}`, shot: `shot-${s}`, status: "done", at });
      addTake.run({ id: `run-${s}`, shot: `shot-${s}`, status: "generating", at });
      db.prepare("UPDATE shots SET approved_take_id = ? WHERE id = ?").run(
        `done-${s}`,
        `shot-${s}`,
      );
    }

    db.prepare("DELETE FROM scenes WHERE id = 'a'").run();

    expect(db.prepare("SELECT id, approved_take_id FROM shots").all()).toEqual([
      { id: "shot-b", approved_take_id: "done-b" },
    ]);
    expect(db.prepare("SELECT id FROM takes ORDER BY seq").all()).toEqual([
      { id: "done-b" },
      { id: "run-b" },
    ]);
  });

  it("forbids two active generations of one shot", () => {
    db.exec(`
      INSERT INTO scenes (id, title, source_text, created_at) VALUES ('s', 't', 'x', '2026-01-01T00:00:00Z');
      INSERT INTO shots (id, scene_id, n, duration, characters, action, location, time_of_day, outfits)
        VALUES ('sh', 's', 1, 3, '[]', 'a', 'l', 'd', '{}');
    `);
    const add = db.prepare(
      `INSERT INTO takes (id, shot_id, shot_version, status, prompt, seed, created_at)
       VALUES (@id, 'sh', 1, @status, 'p', @id, '2026-01-01T00:00:00Z')`,
    );
    add.run({ id: "t1", status: "done" });
    add.run({ id: "t2", status: "generating" });
    expect(() => add.run({ id: "t3", status: "queued" })).toThrow(/UNIQUE/);
  });
});
