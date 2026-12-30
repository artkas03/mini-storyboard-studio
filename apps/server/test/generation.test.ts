import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  DEFAULT_SETTINGS,
  type Queue,
  type ServerEvent,
  serverEventSchema,
  type ShotView,
} from "@storyboard/shared";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { EventBus } from "../src/events/bus.ts";
import { Changes } from "../src/events/changes.ts";
import { GenerationError } from "../src/generation/generator.ts";
import { GenerationQueue, type QueueOptions } from "../src/generation/queue.ts";
import { queueScene, queueShot } from "../src/generation/start.ts";
import { saveSettings } from "../src/repositories/settings.ts";
import { readShotView, readShotViews } from "../src/shots/views.ts";
import { addScene, heldGenerator, noImages } from "./fixtures/generation.ts";

let db: Db;
let closers: (() => Promise<void>)[];

beforeEach(() => {
  db = openDb(":memory:");
  closers = [];
});

afterEach(async () => {
  for (const close of closers) await close();
  db.close();
});

const RETRY_DELAY_MS = 5;

const noLlm = { generate: () => Promise.reject(new Error("Unexpected LLM request")) };

function startApp() {
  const held = heldGenerator();
  const app = buildApp({
    db,
    llm: noLlm,
    llmConfigured: true,
    imageGenerator: held.generator,
    images: noImages,
    logLevel: "silent",
  });
  closers.push(() => endAll(held, () => app.close()));

  return { app, held };
}

function startQueue(options: QueueOptions = {}, images = noImages) {
  const held = heldGenerator();
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const bus = new EventBus(log);
  const events: ServerEvent[] = [];
  bus.subscribe((event) => events.push(event));

  const queue = new GenerationQueue(db, held.generator, images, new Changes(db, bus), log, {
    retryDelayMs: RETRY_DELAY_MS,
    ...options,
  });
  closers.push(() => endAll(held, () => queue.stop()));

  return { queue, held, events, log, bus };
}

type Held = ReturnType<typeof heldGenerator>;

/** The held generator ignores cancelling, so stopping has to be helped. */
async function endAll(held: Held, stop: () => Promise<unknown>): Promise<void> {
  held.endWhenCancelled();
  await stop();
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

const statuses = (sceneId: string) =>
  readShotViews(db, sceneId).map((shot) => shot.takes.map((take) => take.status).join());

type App = ReturnType<typeof buildApp>;

const generate = (app: App, shotId: string) =>
  app.inject({ method: "POST", url: `/api/shots/${shotId}/takes` });
const runAll = (app: App, sceneId: string) =>
  app.inject({ method: "POST", url: `/api/scenes/${sceneId}/takes` });
const edit = (app: App, shotId: string, payload: object) =>
  app.inject({ method: "PATCH", url: `/api/shots/${shotId}`, payload });
const approve = (app: App, shotId: string, takeId: string) =>
  app.inject({ method: "PUT", url: `/api/shots/${shotId}/approval`, payload: { takeId } });

const takeOf = (shotId: string, index = 0) => readShotView(db, shotId)!.takes[index]!;

describe("the limit of 3", () => {
  it("holds for 9 takes of two scenes, which start in the order they were queued", async () => {
    const { app, held } = startApp();
    addScene(db, "a", 5);
    addScene(db, "b", 4);

    await runAll(app, "a");
    await runAll(app, "b");
    const seeds = db.prepare("SELECT seed FROM takes ORDER BY seq").pluck().all();
    expect(seeds).toHaveLength(9);
    expect(held.running()).toBe(3);

    for (let i = 0; i < 9; i += 1) {
      held.started[i]!.succeed();
      await settle();
    }

    expect(held.maxRunning()).toBe(3);
    expect(held.started.map((g) => g.seed)).toEqual(seeds);
    expect([...statuses("a"), ...statuses("b")]).toEqual(Array(9).fill("done"));
  });

  it("counts a cancelled generation of a deleted scene until it really ends", async () => {
    const { queue, held, events, log } = startQueue();
    addScene(db, "gone", 5);
    addScene(db, "kept", 4);
    queueScene(db, "gone");
    queueScene(db, "kept");
    queue.takesAdded();

    db.prepare("DELETE FROM scenes WHERE id = 'gone'").run();
    queue.sceneDeleted("gone");
    await settle();

    addScene(db, "later", 1);
    queueScene(db, "later");
    queue.takesAdded();

    expect(held.started.map((g) => g.signal.aborted)).toEqual([true, true, true]);
    expect(held.running()).toBe(3);
    const queued = events.at(-1);
    expect(queued?.type === "queue.updated" && queued.data.items.map((i) => i.sceneId)).toEqual(
      [...Array(4).fill("kept"), "later"],
    );

    events.length = 0;
    held.started[0]!.succeed();
    held.started[1]!.fail(new Error("Aborted"));
    held.started[2]!.succeed();
    await settle();

    expect(held.maxRunning()).toBe(3);
    expect(statuses("kept")).toEqual(["generating", "generating", "generating", "queued"]);
    expect(events.every((e) => e.type !== "shot.updated" || e.data.sceneId === "kept")).toBe(true);
    expect(log.error).not.toHaveBeenCalled();
  });
});

describe("a failed generation", () => {
  it("keeps its reason, does not stop the others and is not repeated", async () => {
    const { app, held } = startApp();
    const shots = addScene(db, "s", 4);
    await runAll(app, "s");

    held.started[0]!.fail(new GenerationError("Причина"));
    await settle();
    for (const generation of held.started.slice(1)) generation.succeed();
    await settle();

    expect(statuses("s")).toEqual(["error", "done", "done", "done"]);
    expect(takeOf(shots[0]!)).toMatchObject({
      error: "Причина",
      errorCode: "generation_failed",
      imageUrl: null,
    });
    expect(held.started).toHaveLength(4);
  });

  it("can be started again by hand, and the failed take stays", async () => {
    const { app, held } = startApp();
    const [shot] = addScene(db, "s", 1);
    await generate(app, shot!);
    held.started[0]!.fail(new GenerationError("Причина"));
    await settle();

    expect((await generate(app, shot!)).statusCode).toBe(202);
    expect(statuses("s")).toEqual(["error,generating"]);
  });

  it.each([
    ["an unexpected error", (held: Held) => held.started[0]!.fail(new Error("secret detail"))],
    ["a URL that is not https", (held: Held) => held.started[0]!.succeed("http://example.com/a")],
    ["a relative URL", (held: Held) => held.started[0]!.succeed("/a.png")],
  ])("hides the details of %s behind an internal error", async (_case, end) => {
    const { app, held } = startApp();
    const [shot] = addScene(db, "s", 1);
    await generate(app, shot!);

    end(held);
    await settle();

    expect(takeOf(shot!)).toMatchObject({ status: "error", errorCode: "internal", imageUrl: null });
    expect(takeOf(shot!).error).toContain("Помилка сервера");
  });
});

describe("logging", () => {
  it("records the start and the end of a generation without the prompt", async () => {
    const { queue, held, log } = startQueue();
    const shots = addScene(db, "s", 2);
    queueScene(db, "s");
    queue.takesAdded();
    const { prompt } = takeOf(shots[0]!);

    held.started[0]!.succeed();
    held.started[1]!.fail(new GenerationError("Причина"));
    await settle();

    const ids = shots.map((shotId) => ({ takeId: takeOf(shotId).id, shotId, sceneId: "s" }));
    const durationMs = expect.any(Number);
    expect(log.info.mock.calls).toEqual([
      [ids[0], "Generation started"],
      [ids[1], "Generation started"],
      [{ ...ids[0], durationMs }, "Generation finished"],
    ]);
    expect(log.warn.mock.calls).toEqual([
      [{ ...ids[1], durationMs, err: expect.any(GenerationError) }, "Generation failed"],
    ]);
    expect(JSON.stringify([log.info.mock.calls, log.warn.mock.calls])).not.toContain(
      JSON.stringify(prompt).slice(1, -1),
    );
  });

  it("does not call a cancelled generation finished", async () => {
    const { queue, held, log } = startQueue();
    addScene(db, "s", 1);
    queueScene(db, "s");
    queue.takesAdded();

    db.prepare("DELETE FROM scenes WHERE id = 's'").run();
    queue.sceneDeleted("s");
    held.started[0]!.succeed();
    await settle();

    expect(log.info.mock.calls.map(([, message]) => message)).toEqual(["Generation started"]);
  });
});

describe("a generation without an answer", () => {
  it("ends with a clear error, frees its slot and drops a late answer", async () => {
    const { queue, held } = startQueue({ timeoutMs: 30 });
    const [shot] = addScene(db, "s", 4) as [string];
    queueScene(db, "s");
    queue.takesAdded();
    held.started[1]!.succeed();
    held.started[2]!.succeed();

    await vi.waitFor(() => expect(takeOf(shot).status).toBe("error"));

    const failed = takeOf(shot);
    expect(failed).toMatchObject({ errorCode: "generation_failed", imageUrl: null });
    expect(failed.error).toContain("надто довго");
    expect(held.started[0]!.signal.aborted).toBe(true);
    expect(held.started).toHaveLength(4);

    held.started[0]!.succeed();
    await settle();
    expect(takeOf(shot)).toEqual(failed);
    expect(queueShot(db, shot)).toBeNull();
  });

  it("gives the same reason when the generator obeys the signal", async () => {
    const { queue, held } = startQueue({ timeoutMs: 30 });
    const [shot] = addScene(db, "s", 1) as [string];
    queueScene(db, "s");
    queue.takesAdded();
    const { signal, fail } = held.started[0]!;
    signal.addEventListener("abort", () => fail(new DOMException("Aborted", "AbortError")));

    await vi.waitFor(() => expect(takeOf(shot).status).toBe("error"));

    expect(takeOf(shot).errorCode).toBe("generation_failed");
  });

  it("does not hold a slot for ever after its scene is deleted", async () => {
    const { queue, held } = startQueue({ timeoutMs: 30 });
    addScene(db, "gone", 3);
    addScene(db, "kept", 1);
    queueScene(db, "gone");
    queueScene(db, "kept");
    queue.takesAdded();
    db.prepare("DELETE FROM scenes WHERE id = 'gone'").run();

    queue.sceneDeleted("gone");
    await settle();
    expect(held.started).toHaveLength(3);

    await vi.waitFor(() => expect(held.started).toHaveLength(4));
  });

  it("does not hold a stopping server", async () => {
    const { queue } = startQueue();
    addScene(db, "s", 1);
    queueScene(db, "s");
    queue.takesAdded();

    const stoppedAt = Date.now();
    await queue.stop();

    expect(Date.now() - stoppedAt).toBeLessThan(1_000);
    expect(statuses("s")).toEqual(["generating"]);
  });
});

function breakWrites(code: "SQLITE_FULL" | "SQLITE_CORRUPT", condition: string): void {
  db.function("fail_write", () => {
    throw new Database.SqliteError("broken write", code);
  });
  db.exec(`
    CREATE TRIGGER broken BEFORE UPDATE ON takes WHEN ${condition}
    BEGIN SELECT fail_write(); END
  `);
}

const repairWrites = () => db.exec("DROP TRIGGER broken");

const ENDED = "NEW.status IN ('done', 'error')";

describe("a database that is unavailable for a while", () => {
  it.each([
    ["an image", "done", (held: Held) => held.started[0]!.succeed()],
    ["a failure", "error", (held: Held) => held.started[0]!.fail(new GenerationError("Причина"))],
  ])("saves %s once writing works again, without generating twice", async (_case, status, end) => {
    const { queue, held, log } = startQueue();
    const [shot] = addScene(db, "s", 5) as [string];
    queueScene(db, "s");
    queue.takesAdded();

    breakWrites("SQLITE_FULL", ENDED);
    end(held);
    await vi.waitFor(() => expect(log.error.mock.calls.length).toBeGreaterThan(1));
    expect(takeOf(shot).status).toBe("generating");
    expect(held.started).toHaveLength(3);
    expect(log.error.mock.calls.every(([details]) => details.err.code === "SQLITE_FULL")).toBe(true);

    repairWrites();
    await vi.waitFor(() => expect(takeOf(shot).status).toBe(status));
    expect(held.started.filter((g) => g.seed === takeOf(shot).seed)).toHaveLength(1);
    expect(queueShot(db, shot)).toBeNull();

    for (let i = 1; i < 6; i += 1) {
      await vi.waitFor(() => expect(held.started.length).toBeGreaterThan(i));
      held.started[i]!.succeed();
      await settle();
      queue.takesAdded();
    }
    expect(held.started).toHaveLength(6);
    expect(held.maxRunning()).toBe(3);
  });

  it("lets other takes run while one result waits to be saved", async () => {
    const { queue, held } = startQueue();
    const [shot] = addScene(db, "s", 5) as [string];
    queueScene(db, "s");
    queue.takesAdded();
    breakWrites("SQLITE_FULL", `${ENDED} AND NEW.shot_id = '${shot}'`);

    for (let i = 0; i < 5; i += 1) {
      held.started[i]!.succeed();
      await settle();
    }

    expect(statuses("s")).toEqual(["generating", "done", "done", "done", "done"]);
  });

  it("does not stall the queue when a take could not be started", async () => {
    const { queue, held } = startQueue();
    addScene(db, "s", 1);
    queueScene(db, "s");
    breakWrites("SQLITE_FULL", "NEW.status = 'generating'");

    expect(() => queue.takesAdded()).not.toThrow();
    expect(held.started).toHaveLength(0);

    repairWrites();
    await vi.waitFor(() => expect(held.started).toHaveLength(1));
  });

  it("does not hold a stopping server", async () => {
    const { queue, held, log } = startQueue();
    addScene(db, "s", 1);
    queueScene(db, "s");
    queue.takesAdded();
    breakWrites("SQLITE_FULL", ENDED);
    held.started[0]!.succeed();
    await vi.waitFor(() => expect(log.error.mock.calls.length).toBeGreaterThan(1));

    await queue.stop();

    const attempts = log.error.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * 4));
    expect(log.error.mock.calls).toHaveLength(attempts);
    expect(statuses("s")).toEqual(["generating"]);
  });
});

describe("a write that can never succeed", () => {
  const pauses = () => new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * 6));

  it("ends the take with an internal error and frees the slot", async () => {
    const { queue, held, log } = startQueue();
    const [shot] = addScene(db, "s", 4) as [string];
    queueScene(db, "s");
    queue.takesAdded();
    breakWrites("SQLITE_CORRUPT", `NEW.status = 'done' AND NEW.shot_id = '${shot}'`);

    held.started[0]!.succeed();
    await settle();

    expect(takeOf(shot)).toMatchObject({ status: "error", errorCode: "internal", imageUrl: null });
    expect(held.started).toHaveLength(4);
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it("does not stop the queue or repeat when even the error cannot be saved", async () => {
    const { queue, held, log } = startQueue();
    const broken = addScene(db, "broken", 3);
    addScene(db, "s", 3);
    queueScene(db, "broken");
    queueScene(db, "s");
    queue.takesAdded();
    breakWrites(
      "SQLITE_CORRUPT",
      `${ENDED} AND NEW.shot_id IN (${broken.map((id) => `'${id}'`).join()})`,
    );

    for (const generation of held.started.slice()) generation.succeed();
    await settle();
    expect(held.started).toHaveLength(6);

    const logged = log.error.mock.calls.length;
    await pauses();
    expect(log.error).toHaveBeenCalledTimes(logged);

    for (const generation of held.started.slice(3)) generation.succeed();
    await settle();
    expect(statuses("s")).toEqual(["done", "done", "done"]);
  });

  it("ends a take that cannot be started, and the next ones run", async () => {
    const { queue, held } = startQueue();
    const [shot] = addScene(db, "s", 2) as [string];
    queueScene(db, "s");
    breakWrites("SQLITE_CORRUPT", `NEW.status = 'generating' AND NEW.shot_id = '${shot}'`);

    queue.takesAdded();

    expect(statuses("s")).toEqual(["error", "generating"]);
    expect(takeOf(shot).errorCode).toBe("internal");
    expect(held.started).toHaveLength(1);
  });

  it("is not repeated when a take can be neither started nor ended", async () => {
    const { queue, held, log } = startQueue();
    addScene(db, "s", 1);
    queueScene(db, "s");
    breakWrites("SQLITE_CORRUPT", "TRUE");

    queue.takesAdded();
    const logged = log.error.mock.calls.length;
    await pauses();

    expect(log.error).toHaveBeenCalledTimes(logged);
    expect(held.started).toHaveLength(0);
  });
});

describe("stopping the queue", () => {
  it("does not wait out the pause before the next attempt to save", async () => {
    const { queue, held, log } = startQueue({ retryDelayMs: 60_000 });
    addScene(db, "s", 1);
    queueScene(db, "s");
    queue.takesAdded();
    breakWrites("SQLITE_FULL", ENDED);
    held.started[0]!.fail(new GenerationError("Причина"));
    await vi.waitFor(() => expect(log.error).toHaveBeenCalled());

    const stoppedAt = Date.now();
    await queue.stop();

    expect(Date.now() - stoppedAt).toBeLessThan(1_000);
  });

  it("cancels the next attempt to start a take", async () => {
    const { queue, events } = startQueue();
    addScene(db, "s", 1);
    queueScene(db, "s");
    breakWrites("SQLITE_FULL", "NEW.status = 'generating'");
    queue.takesAdded();

    await queue.stop();
    repairWrites();
    events.length = 0;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * 4));

    expect(events).toEqual([]);
    expect(statuses("s")).toEqual(["queued"]);
  });
});

describe("a database locked by another program", () => {
  let dir: string;
  let other: Db;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "storyboard-lock-"));
    const file = path.join(dir, "test.db");

    db.close();
    db = openDb(file);
    other = openDb(file);
  });

  afterEach(async () => {
    other.close();
    for (const close of closers.splice(0)) await close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function measure(action: () => void): number {
    const startedAt = Date.now();
    action();
    return Date.now() - startedAt;
  }

  it("is waited for only briefly, and a waiting result is saved after the lock ends", async () => {
    const { queue, held, log } = startQueue({ retryDelayMs: 50 });
    const [shot] = addScene(db, "s", 1) as [string];
    queueScene(db, "s");
    queue.takesAdded();

    other.exec("BEGIN IMMEDIATE");
    held.started[0]!.succeed();
    const failedAt = Date.now();
    await vi.waitFor(() => expect(log.error).toHaveBeenCalled());
    expect(Date.now() - failedAt).toBeLessThan(2_000);
    expect(log.error.mock.calls[0]![0].err.code).toBe("SQLITE_BUSY");

    other.exec("ROLLBACK");
    await vi.waitFor(() => expect(takeOf(shot).status).toBe("done"));
  });

  it("delays the start of a take without failing it", async () => {
    const { queue, held } = startQueue({ retryDelayMs: 50 });
    addScene(db, "s", 1);
    queueScene(db, "s");

    other.exec("BEGIN IMMEDIATE");
    expect(measure(() => queue.takesAdded())).toBeLessThan(2_000);
    expect(held.started).toHaveLength(0);
    expect(db.pragma("busy_timeout", { simple: true })).toBe(5_000);

    other.exec("ROLLBACK");
    await vi.waitFor(() => expect(held.started).toHaveLength(1));
  });
});

describe("a restart", () => {
  it("queues interrupted takes again, before the ones that were waiting, and finishes them", async () => {
    const shots = addScene(db, "s", 5);
    const first = heldGenerator();
    const before = buildApp({
      db,
      llm: noLlm,
      llmConfigured: true,
      imageGenerator: first.generator,
      images: noImages,
      logLevel: "silent",
    });
    await runAll(before, "s");
    await endAll(first, () => before.close());
    expect(statuses("s")).toEqual(["generating", "generating", "generating", "queued", "queued"]);

    const { held } = startApp();
    expect(held.started.map((g) => g.seed)).toEqual(
      shots.slice(0, 3).map((shot) => takeOf(shot).seed),
    );

    for (let i = 0; i < 5; i += 1) {
      held.started[i]!.succeed();
      await settle();
    }
    expect(statuses("s")).toEqual(Array(5).fill("done"));
    expect(held.maxRunning()).toBe(3);
  });

  it("moves an interrupted take to the current version only if its shot was edited", async () => {
    const [edited, untouched] = addScene(db, "s", 2) as [string, string];
    const first = heldGenerator();
    const before = buildApp({
      db,
      llm: noLlm,
      llmConfigured: true,
      imageGenerator: first.generator,
      images: noImages,
      logLevel: "silent",
    });
    await runAll(before, "s");
    await edit(before, edited, { action: "Maya stands up" });
    const [oldEdited, oldUntouched] = [takeOf(edited), takeOf(untouched)];
    await endAll(first, () => before.close());

    const { app, held } = startApp();

    expect(takeOf(edited)).toMatchObject({ id: oldEdited.id, seed: oldEdited.seed, shotVersion: 2 });
    expect(takeOf(untouched)).toEqual({ ...oldUntouched, startedAt: expect.any(String) });
    expect(held.started[0]!.prompt).toContain("Action: Maya stands up");
    expect(held.started[1]!.prompt).toBe(oldUntouched.prompt);

    held.started[0]!.succeed();
    await settle();
    expect((await approve(app, edited, oldEdited.id)).statusCode).toBe(200);
  });
});

describe("starting a take", () => {
  it("is refused while the shot has an active one, queued or generating", async () => {
    const { app } = startApp();
    const shots = addScene(db, "s", 4);
    await runAll(app, "s");

    for (const shot of [shots[0]!, shots[3]!]) {
      const response = await generate(app, shot);
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe("conflict");
    }
    expect(db.prepare("SELECT COUNT(*) FROM takes").pluck().get()).toBe(4);
  });

  it("is refused for a shot with issues", async () => {
    const { app, held } = startApp();
    const [shot] = addScene(db, "s", 1);
    db.prepare("UPDATE shots SET duration = 60").run();

    expect((await generate(app, shot!)).statusCode).toBe(409);
    expect(held.started).toHaveLength(0);
  });

  it("answers 404 for an unknown shot or scene", async () => {
    const { app } = startApp();
    expect((await generate(app, "none")).statusCode).toBe(404);
    expect((await runAll(app, "none")).statusCode).toBe(404);
  });

  it("gives every take its own seed and a full prompt, and keeps old takes", async () => {
    const { app, held } = startApp();
    const [shot] = addScene(db, "s", 1);
    await generate(app, shot!);
    held.started[0]!.succeed();
    await settle();
    await generate(app, shot!);

    const { takes, action } = readShotView(db, shot!)!;
    expect(takes.map((take) => take.status)).toEqual(["done", "generating"]);
    expect(new Set(takes.map((take) => take.seed)).size).toBe(2);
    expect(takes[1]!.prompt).toContain("red silk slip dress");
    expect(takes[1]!.prompt).toContain(`Action: ${action}`);
    expect(held.started[1]!.prompt).toBe(takes[1]!.prompt);
  });
});

describe("run all", () => {
  it("skips shots with issues, an active take or an image of the current version", async () => {
    const { app, held } = startApp();
    const [done, active, invalid, failed, stale, fresh] = addScene(db, "s", 6) as [
      string, string, string, string, string, string,
    ];

    for (const shot of [done, failed, stale]) await generate(app, shot);
    held.started[0]!.succeed();
    held.started[1]!.fail(new GenerationError("Причина"));
    held.started[2]!.succeed();
    await settle();
    await edit(app, stale, { action: "Maya stands up" });
    await generate(app, active);
    db.prepare("UPDATE shots SET duration = 60 WHERE id = ?").run(invalid);

    const response = await runAll(app, "s");

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ shotIds: [failed, stale, fresh] });
    expect(readShotView(db, done)!.takes).toHaveLength(1);
  });

  it("repeats a failed newest take beside an older image, unless the shot is approved", async () => {
    const { app, held } = startApp();
    const [failed, approved, repaired] = addScene(db, "s", 3) as [string, string, string];
    const shots = [failed, approved, repaired];
    const failure = () => new GenerationError("Причина");

    for (const shot of shots) await generate(app, shot);
    held.started[0]!.succeed();
    held.started[1]!.succeed();
    held.started[2]!.fail(failure());
    await settle();
    for (const shot of shots) await generate(app, shot);
    held.started[3]!.fail(failure());
    held.started[4]!.fail(failure());
    held.started[5]!.succeed();
    await settle();
    await approve(app, approved, takeOf(approved).id);

    expect((await runAll(app, "s")).json()).toEqual({ shotIds: [failed] });
    expect(shots.map((shot) => readShotView(db, shot)!.takes.length)).toEqual([3, 2, 2]);
  });
});

describe("editing a shot", () => {
  async function shotWithApprovedTake() {
    const { app, held } = startApp();
    const [shot] = addScene(db, "s", 1) as [string];
    await generate(app, shot);
    held.started[0]!.succeed();
    await settle();
    await approve(app, shot, takeOf(shot).id);
    expect(readShotView(db, shot)!.approvedTakeId).toBe(takeOf(shot).id);

    return { app, held, shot };
  }

  it("raises the version, removes the approval and keeps the take, now stale", async () => {
    const { app, shot } = await shotWithApprovedTake();

    const response = await edit(app, shot, { action: "  Maya stands up " });
    const view = response.json() as ShotView;

    expect(view).toMatchObject({ action: "Maya stands up", version: 2, approvedTakeId: null });
    expect(view.takes).toMatchObject([{ status: "done", shotVersion: 1 }]);
    expect((await approve(app, shot, view.takes[0]!.id)).statusCode).toBe(409);
  });

  it("keeps the version, approval and takes when nothing changes, and announces nothing", async () => {
    const { app, shot } = await shotWithApprovedTake();
    db.prepare("UPDATE shots SET action = action || ' '").run();
    const before = readShotView(db, shot)!;
    const { duration, characters } = before;
    const action = before.action.trim();
    const line = before.line!;

    const published = vi.spyOn(EventBus.prototype, "publish");
    const identical = await edit(app, shot, { action, line, duration, characters });
    const spaced = await edit(app, shot, {
      action: `  ${action}\n`,
      line: { ...line, text: ` ${line.text} ` },
    });
    const calls = published.mock.calls.length;
    published.mockRestore();

    for (const response of [identical, spaced]) {
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual(before);
    }
    expect(readShotView(db, shot)).toEqual(before);
    expect(calls).toBe(0);
  });

  it("of the duration keeps the takes, and asks for a new approval", async () => {
    const { app, shot } = await shotWithApprovedTake();
    const before = readShotView(db, shot)!;
    const published = vi.spyOn(EventBus.prototype, "publish");

    const { action, line, characters } = before;
    const response = await edit(app, shot, { action, line, characters, duration: 5 });
    const types = published.mock.calls.map(([event]) => event.type);
    published.mockRestore();

    expect(response.json()).toEqual({ ...before, duration: 5, approvedTakeId: null });
    expect(types).toEqual(["shot.updated"]);
    expect((await approve(app, shot, before.takes[0]!.id)).statusCode).toBe(200);
  });

  it("of the duration together with another field makes the takes stale", async () => {
    const { app, shot } = await shotWithApprovedTake();

    const view = (await edit(app, shot, { duration: 5, action: "Maya stands up" })).json();

    expect(view).toMatchObject({ version: 2, duration: 5, approvedTakeId: null });
    expect((await approve(app, shot, view.takes[0].id)).statusCode).toBe(409);
  });

  it("of the duration does not touch a generating or a waiting take", async () => {
    const { app, held } = startApp();
    const shots = addScene(db, "s", 4) as [string, string, string, string];
    await runAll(app, "s");
    const edited = [shots[0], shots[3]];
    const before = edited.map((shot) => takeOf(shot));

    for (const shot of edited) await edit(app, shot, { duration: 5 });
    expect(edited.map((shot) => takeOf(shot))).toEqual(before);

    for (const index of [0, 3]) {
      held.started[index]!.succeed();
      await settle();
    }
    for (const shot of edited) {
      expect((await approve(app, shot, takeOf(shot).id)).statusCode).toBe(200);
    }
  });

  it("of the duration is refused when the line no longer fits", async () => {
    const { app, shot } = await shotWithApprovedTake();
    const text = "one two three four five six seven";
    db.prepare("UPDATE shots SET line = ?").run(JSON.stringify({ speaker: "maya", text }));
    const before = readShotView(db, shot)!;
    expect(before.issues).toEqual([]);

    const refused = await edit(app, shot, { duration: 2 });

    expect(refused.statusCode).toBe(400);
    expect(Object.keys(refused.json().error.fields)).toEqual(["line"]);
    expect(readShotView(db, shot)).toEqual(before);
  });

  it("of the duration outdates a picture with an old look, like any lost approval", async () => {
    const { app, shot } = await shotWithApprovedTake();
    const url = "/api/characters/maya";
    await app.inject({ method: "PATCH", url, payload: { look: "short grey hair" } });

    const view = (await edit(app, shot, { duration: 5 })).json();

    expect(view).toMatchObject({ version: 2, duration: 5, approvedTakeId: null });
    expect(view.takes).toMatchObject([{ shotVersion: 1 }]);
  });

  it("of the duration keeps the picture after a new name and a new default outfit", async () => {
    const { app, shot } = await shotWithApprovedTake();
    const before = readShotView(db, shot)!;
    expect(before.outfits.maya).toBeDefined();
    const payload = { name: "Anna", outfit: "black coat" };
    await app.inject({ method: "PATCH", url: "/api/characters/maya", payload });

    const response = await edit(app, shot, { duration: 5 });

    expect(response.json()).toEqual({ ...before, duration: 5, approvedTakeId: null });
  });

  it("ignores spaces around a stored action that the edit does not send", async () => {
    const { app, shot } = await shotWithApprovedTake();
    db.prepare("UPDATE shots SET action = ' ' || action || ' '").run();
    const before = readShotView(db, shot)!;

    const response = await edit(app, shot, { duration: before.duration });

    expect(response.json()).toEqual(before);
  });

  it("updates a waiting take, which keeps its place and can be approved", async () => {
    const { app, held } = startApp();
    const shots = addScene(db, "s", 5) as [string, string, string, string, string];
    await runAll(app, "s");
    const waiting = shots[3];
    const before = takeOf(waiting);
    const otherWaiting = takeOf(shots[4]);

    const view = (await edit(app, waiting, { action: "Maya stands up" })).json() as ShotView;

    expect(view.takes).toEqual([
      { ...before, shotVersion: 2, prompt: expect.stringContaining("Action: Maya stands up") },
    ]);
    expect(takeOf(shots[4])).toEqual(otherWaiting);

    held.started[0]!.succeed();
    await settle();
    expect(held.started[3]).toMatchObject({ seed: before.seed, prompt: view.takes[0]!.prompt });

    held.started[3]!.succeed();
    await settle();
    expect((await approve(app, waiting, before.id)).statusCode).toBe(200);
  });

  it("does not touch a waiting take when it is refused", async () => {
    const { app } = startApp();
    const shots = addScene(db, "s", 4) as [string, string, string, string];
    await runAll(app, "s");
    const before = readShotView(db, shots[3]);

    const refused = await edit(app, shots[3], { action: "Maya stands up", duration: 60 });

    expect(refused.statusCode).toBe(400);
    expect(readShotView(db, shots[3])).toEqual(before);
  });

  it("during a generation makes the arriving take stale", async () => {
    const { app, held } = startApp();
    const [shot] = addScene(db, "s", 1) as [string];
    await generate(app, shot);
    const { prompt } = takeOf(shot);
    await edit(app, shot, { action: "Maya stands up" });
    expect(takeOf(shot).prompt).toBe(prompt);
    held.started[0]!.succeed();
    await settle();

    expect(takeOf(shot)).toMatchObject({ status: "done", shotVersion: 1 });
    expect((await approve(app, shot, takeOf(shot).id)).statusCode).toBe(409);
    expect(readShotView(db, shot)!.approvedTakeId).toBeNull();
  });

  it("is refused with the field name and saves nothing when a limit is broken", async () => {
    const { app, shot } = await shotWithApprovedTake();
    const before = readShotView(db, shot);

    const tooLong = { speaker: "maya", text: "word ".repeat(40) };
    const cases: [object, string][] = [
      [{ duration: 60 }, "duration"],
      [{ line: tooLong }, "line"],
      [{ line: { speaker: "waiter", text: "Wine" } }, "line"],
      [{ characters: ["waiter"] }, "characters"],
      [{ action: " " }, "action"],
      [{ version: 5 }, "_"],
      [{}, "_"],
    ];
    for (const [payload, field] of cases) {
      const response = await edit(app, shot, payload);
      expect(response.statusCode).toBe(400);
      const { fields } = response.json().error;
      expect(Object.keys(fields)).toEqual([field]);
      expect(fields[field]).toMatch(/[а-яіїє]/i);
    }

    expect(readShotView(db, shot)).toEqual(before);
  });

  it("uses the current settings", async () => {
    const { app } = startApp();
    const [shot] = addScene(db, "s", 1) as [string];
    saveSettings(db, { ...DEFAULT_SETTINGS, maxShotDurationSec: 10 });

    expect((await edit(app, shot, { duration: 9 })).statusCode).toBe(200);
  });

  it("clears stored issues only when the line is edited", async () => {
    const { app } = startApp();
    const [shot] = addScene(db, "s", 1) as [string];
    const issue = { code: "text_changed", message: "Текст змінено" };
    db.prepare("UPDATE shots SET breakdown_issues = ?").run(JSON.stringify([issue]));

    expect((await edit(app, shot, { duration: 4 })).json().issues).toEqual([issue]);
    expect((await edit(app, shot, { line: null })).json().issues).toEqual([]);
  });

  describe("whose line has a remark", () => {
    const line = { speaker: "maya", text: "Wait" };

    async function flaggedShot() {
      const started = await shotWithApprovedTake();
      const issue = { code: "text_changed", message: "Текст змінено" };
      db.prepare("UPDATE shots SET line = ?, breakdown_issues = ?").run(
        JSON.stringify(line),
        JSON.stringify([issue]),
      );

      return { ...started, before: readShotView(db, started.shot)! };
    }

    it("only loses the remark when the line is accepted as it is", async () => {
      const { app, shot, before } = await flaggedShot();
      const published = vi.spyOn(EventBus.prototype, "publish");

      const response = await edit(app, shot, { line });
      const types = published.mock.calls.map(([event]) => event.type);
      published.mockRestore();

      expect(before.approvedTakeId).not.toBeNull();
      expect(response.json()).toEqual({ ...before, issues: [] });
      expect(types).toEqual(["shot.updated"]);
    });

    it("keeps a waiting take as it is when the line is accepted", async () => {
      const { app, shot, before } = await flaggedShot();
      db.prepare("UPDATE takes SET status = 'queued'").run();

      await edit(app, shot, { line });

      expect(takeOf(shot)).toEqual({ ...before.takes[0], status: "queued" });
    });

    it("needs a new approval when the duration changes too", async () => {
      const { app, shot, before } = await flaggedShot();

      const response = await edit(app, shot, { line, duration: 5 });

      expect(response.json()).toEqual({ ...before, issues: [], duration: 5, approvedTakeId: null });
    });

    it.each<[string, object]>([
      ["the action changes too", { line, action: "Maya stands up" }],
      ["the line itself changes", { line: { ...line, text: "Go" } }],
    ])("is edited as usual when %s", async (_case, change) => {
      const { app, shot } = await flaggedShot();

      expect((await edit(app, shot, change)).json()).toMatchObject({
        ...change,
        issues: [],
        version: 2,
        approvedTakeId: null,
        takes: [{ shotVersion: 1 }],
      });
    });
  });

  it("dresses an added character and drops the outfit of a removed one", async () => {
    const { app } = startApp();
    const [shot] = addScene(db, "s", 1) as [string];
    db.prepare(`UPDATE shots SET outfits = '{"maya":"grey jacket"}'`).run();

    const added = (await edit(app, shot, { characters: ["maya", "claire"] })).json() as ShotView;
    expect(added.outfits).toEqual({ maya: "grey jacket", claire: "grey suit, white shirt" });

    const removed = (await edit(app, shot, { characters: ["claire"] })).json() as ShotView;
    expect(removed.outfits).toEqual({ claire: "grey suit, white shirt" });
  });
});

describe("approval", () => {
  it("is refused for an unfinished, failed or foreign take", async () => {
    const { app, held } = startApp();
    const [first, second] = addScene(db, "s", 2) as [string, string];
    await runAll(app, "s");
    expect((await approve(app, first, takeOf(first).id)).statusCode).toBe(409);

    held.started[0]!.fail(new GenerationError("Причина"));
    held.started[1]!.succeed();
    await settle();

    expect((await approve(app, first, takeOf(first).id)).statusCode).toBe(409);
    expect((await approve(app, first, takeOf(second).id)).statusCode).toBe(404);
    expect((await approve(app, "none", takeOf(second).id)).statusCode).toBe(404);
  });

  it("can move to another finished take", async () => {
    const { app, held } = startApp();
    const [shot] = addScene(db, "s", 1) as [string];
    for (const index of [0, 1]) {
      await generate(app, shot);
      held.started[index]!.succeed();
      await settle();
    }

    for (const index of [0, 1]) {
      const { id } = takeOf(shot, index);
      expect((await approve(app, shot, id)).json().approvedTakeId).toBe(id);
    }
  });
});

describe("an approval and an edit", () => {
  it("are each announced once with the stored shot and progress", async () => {
    const { app, held } = startApp();
    const [shot] = addScene(db, "s", 2) as [string];
    await generate(app, shot);
    held.started[0]!.succeed();
    await settle();

    const published = vi.spyOn(EventBus.prototype, "publish");
    const approved = (await approve(app, shot, takeOf(shot).id)).json();
    const edited = (await edit(app, shot, { action: "Maya stands up" })).json();
    const events = published.mock.calls.map(([event]) => event);
    published.mockRestore();

    const event = (view: ShotView, approvedCount: number) => ({
      type: "shot.updated",
      data: { sceneId: "s", shot: view, progress: { approved: approvedCount, total: 2 } },
    });
    expect(events).toEqual([event(approved, 1), event(edited, 0)]);
  });
});

describe("removing an approval", () => {
  const unapprove = (app: App, shotId: string) =>
    app.inject({ method: "DELETE", url: `/api/shots/${shotId}/approval` });

  it("keeps the version and takes, is announced once, and the take can be approved again", async () => {
    const { app, held } = startApp();
    const [shot] = addScene(db, "s", 1) as [string];
    await generate(app, shot);
    held.started[0]!.succeed();
    await settle();
    await approve(app, shot, takeOf(shot).id);
    const before = readShotView(db, shot)!;

    const published = vi.spyOn(EventBus.prototype, "publish");
    const first = await unapprove(app, shot);
    const repeated = await unapprove(app, shot);
    const events = published.mock.calls.map(([event]) => event);
    published.mockRestore();

    const expected = { ...before, approvedTakeId: null };
    for (const response of [first, repeated]) {
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual(expected);
    }
    expect(events).toEqual([
      {
        type: "shot.updated",
        data: { sceneId: "s", shot: expected, progress: { approved: 0, total: 1 } },
      },
    ]);

    expect((await approve(app, shot, takeOf(shot).id)).json()).toEqual(before);
  });

  it("leaves other shots approved", async () => {
    const { app, held } = startApp();
    const shots = addScene(db, "s", 2) as [string, string];
    await runAll(app, "s");
    for (const generation of held.started) generation.succeed();
    await settle();
    for (const shot of shots) await approve(app, shot, takeOf(shot).id);

    await unapprove(app, shots[0]);

    expect(readShotViews(db, "s").map((shot) => shot.approvedTakeId)).toEqual([
      null,
      takeOf(shots[1]).id,
    ]);
  });

  it("answers 404 for an unknown shot", async () => {
    const { app } = startApp();
    expect((await unapprove(app, "none")).statusCode).toBe(404);
  });
});

describe("the queue view", () => {
  it("lists running takes first, then waiting ones in order, across scenes", async () => {
    const { app, held } = startApp();
    addScene(db, "a", 3);
    addScene(db, "b", 2);
    await runAll(app, "a");
    await runAll(app, "b");
    held.started[1]!.succeed();
    await settle();

    const { items } = (await app.inject("/api/queue")).json() as Queue;

    expect(items.map((i) => [i.sceneTitle, i.shotN, i.status, i.startedAt !== null])).toEqual([
      ["Scene a", 1, "generating", true],
      ["Scene a", 3, "generating", true],
      ["Scene b", 1, "generating", true],
      ["Scene b", 2, "queued", false],
    ]);
  });
});

describe("events", () => {
  it("carry the stored state after every change and match the shared schema", async () => {
    const { queue, held, events } = startQueue();
    const [shot] = addScene(db, "s", 1) as [string];
    queueScene(db, "s");
    queue.takesAdded();
    held.started[0]!.succeed();
    await settle();

    for (const event of events) expect(serverEventSchema.parse(event)).toEqual(event);

    const seen = events.map((event) => {
      if (event.type === "shot.updated") return event.data.shot.takes[0]!.status;
      return event.type === "queue.updated" ? event.data.items.length : event.type;
    });
    expect(seen).toEqual(["generating", 1, "done", 0]);
    const last = events.findLast((event) => event.type === "shot.updated");
    expect(last?.data).toMatchObject({
      shot: { id: shot },
      progress: { approved: 0, total: 1 },
    });
  });

  it("reach the other listeners and do not stop the queue when one listener throws", async () => {
    const { queue, held, log, bus } = startQueue();
    const received: string[] = [];
    bus.subscribe(() => {
      throw new Error("Broken listener");
    });
    bus.subscribe((event) => received.push(event.type));

    addScene(db, "s", 4);
    queueScene(db, "s");
    queue.takesAdded();
    for (let i = 0; i < 4; i += 1) {
      held.started[i]!.succeed();
      await settle();
    }

    expect(statuses("s")).toEqual(Array(4).fill("done"));
    expect(received.filter((type) => type === "shot.updated")).toHaveLength(8);
    expect(log.error).toHaveBeenCalled();
  });

  it("leave the takes of an archived scene alone: they finish as usual", async () => {
    const { app, held } = startApp();
    const [shot] = addScene(db, "s", 1) as [string];
    await generate(app, shot);
    db.prepare("UPDATE scenes SET archived_at = '2026-01-02T00:00:00.000Z'").run();

    held.started[0]!.succeed();
    await settle();

    expect(takeOf(shot).status).toBe("done");
  });
});
