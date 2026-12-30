import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type SceneList,
  sceneListSchema,
  type ServerEvent,
  serverEventSchema,
} from "@storyboard/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import type { LlmClient } from "../src/breakdown/llm.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { EventBus } from "../src/events/bus.ts";
import { GenerationError } from "../src/generation/generator.ts";
import { createFileImageStore } from "../src/images/store.ts";
import { createScene, getScene } from "../src/repositories/scenes.ts";
import { readShotViews } from "../src/shots/views.ts";
import { addScene, heldGenerator } from "./fixtures/generation.ts";
import { ROOFTOP_SCENE, toAnswer, validShots } from "./fixtures/rooftop.ts";

const PAGE_SIZE = 30;

let dir: string;
let db: Db;
let app: ReturnType<typeof buildApp>;
let held: ReturnType<typeof heldGenerator>;
let events: ServerEvent[];
let generate: LlmClient["generate"];
let fetchImage: typeof fetch;

beforeEach(() => {
  dir = path.join(mkdtempSync(path.join(tmpdir(), "storyboard-scenes-")), "images");
  mkdirSync(dir);
  db = openDb(":memory:");
  held = heldGenerator();
  generate = () => Promise.reject(new Error("Unexpected LLM request"));
  fetchImage = async () => picture();

  events = [];
  vi.spyOn(EventBus.prototype, "publish").mockImplementation((event) => {
    events.push(serverEventSchema.parse(event));
  });

  app = buildApp({
    db,
    llm: { generate: (request) => generate(request) },
    llmConfigured: true,
    imageGenerator: held.generator,
    images: createFileImageStore({ dir, fetchImage: (...args) => fetchImage(...args) }),
    logLevel: "silent",
  });
  events.length = 0;
});

afterEach(async () => {
  held.endWhenCancelled();
  await app.close();
  db.close();
  vi.restoreAllMocks();
  rmSync(path.dirname(dir), { recursive: true, force: true });
});

const picture = () => new Response("picture", { headers: { "content-type": "image/jpeg" } });
const files = () => readdirSync(dir).sort();
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

/** The queue is announced once for a deleted scene, and again when each cancelled take ends. */
const cancelledTakesEnd = (count: number) =>
  vi.waitFor(() => {
    const announced = events.filter((event) => event.type === "queue.updated");
    expect(announced).toHaveLength(1 + count);
  });

const list = async (query = "") => {
  const response = await app.inject(`/api/scenes${query}`);
  expect(response.statusCode).toBe(200);
  return sceneListSchema.parse(response.json());
};
const nextPage = ({ nextCursor }: SceneList) => list(`?cursor=${encodeURIComponent(nextCursor!)}`);
const ids = ({ scenes }: SceneList) => scenes.map((scene) => scene.id);

const setArchived = (id: string, archived: unknown) =>
  app.inject({ method: "PATCH", url: `/api/scenes/${id}`, payload: { archived } });
const remove = (id: string) => app.inject({ method: "DELETE", url: `/api/scenes/${id}` });
const runAll = (id: string) => app.inject({ method: "POST", url: `/api/scenes/${id}/takes` });

const takesOf = (sceneId: string) => readShotViews(db, sceneId).map((shot) => shot.takes[0]!);

function addSceneAt(id: string, createdAt: string): void {
  db.prepare("INSERT INTO scenes (id, title, source_text, created_at) VALUES (?, ?, 'x', ?)").run(
    id,
    id,
    createdAt,
  );
}

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const numbered = (n: number) => `s${String(n).padStart(3, "0")}`;

describe("the scene list", () => {
  it("shows a scene without its text, with the progress of its shots", async () => {
    const [shot] = addScene(db, "a", 2) as [string];
    await runAll("a");
    held.started[0]!.succeed();
    await vi.waitFor(() => expect(takesOf("a")[0]!.status).toBe("done"));
    const payload = { takeId: takesOf("a")[0]!.id };
    await app.inject({ method: "PUT", url: `/api/shots/${shot}/approval`, payload });

    const { scenes, nextCursor, archivedCount } = await list();

    const { sourceText: _, ...scene } = getScene(db, "a")!;
    expect(scenes).toEqual([{ ...scene, progress: { approved: 1, total: 2 } }]);
    expect(nextCursor).toBeNull();
    expect(archivedCount).toBe(0);
  });

  it("goes page by page from the newest scene, also when many were created at one time", async () => {
    const total = PAGE_SIZE * 2;
    for (let i = 0; i < total; i += 1) {
      // Not in the order of ids, which must not depend on the order of saving.
      const n = (i * 7) % total;
      addSceneAt(numbered(n), at(n < 5 || n >= 50 ? n : 20));
    }

    const first = await list();
    const second = await nextPage(first);

    expect(first.scenes).toHaveLength(PAGE_SIZE);
    expect([...ids(first), ...ids(second)]).toEqual(
      Array.from({ length: total }, (_, i) => numbered(total - 1 - i)),
    );
    expect(second.nextCursor).toBeNull();
  });

  it("has no gaps or repeats when scenes come and go between two pages", async () => {
    for (let n = 0; n < 50; n += 1) addSceneAt(numbered(n), at(Math.floor(n / 10)));
    const first = await list();
    const [newest, last] = [first.scenes[0]!.id, first.scenes.at(-1)!.id];

    addSceneAt("new", at(100));
    await remove(last);
    await setArchived(newest, true);
    await remove(numbered(3));
    await setArchived(numbered(7), true);

    const gone = [numbered(3), numbered(7)];
    const expected = Array.from({ length: 20 }, (_, i) => numbered(19 - i));
    expect(ids(await nextPage(first))).toEqual(expected.filter((id) => !gone.includes(id)));
  });

  it("refuses an unknown filter or cursor", async () => {
    for (const query of ["?archived=1", "?cursor=", "?cursor=abc", "?cursor=2026-01-01"]) {
      const response = await app.inject(`/api/scenes${query}`);
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("validation_error");
    }
  });
});

describe("the archive", () => {
  it("hides a scene from the list, and a restored one returns to its place", async () => {
    for (const n of [1, 2, 3]) addSceneAt(numbered(n), at(n));

    const archived = await setArchived(numbered(2), true);
    expect(archived.statusCode).toBe(200);
    expect(archived.json()).toEqual(getScene(db, numbered(2)));
    expect(await list()).toMatchObject({ scenes: [{ id: "s003" }, { id: "s001" }], archivedCount: 1 });
    expect(await list("?archived=true")).toMatchObject({ scenes: [{ id: "s002" }], archivedCount: 1 });

    expect((await setArchived(numbered(2), false)).json().archivedAt).toBeNull();
    expect(ids(await list("?archived=false"))).toEqual(["s003", "s002", "s001"]);
    expect(ids(await list("?archived=true"))).toEqual([]);
  });

  it("announces a change once; a repeat keeps the time and is silent", async () => {
    addSceneAt("a", at(1));

    const { archivedAt } = (await setArchived("a", true)).json();
    const scene = getScene(db, "a");
    const repeated = (await setArchived("a", true)).json();

    expect(repeated.archivedAt).toBe(archivedAt);
    const progress = { approved: 0, total: 0 };
    expect(events).toEqual([
      { type: "scene.updated", data: { sceneId: "a", scene, progress, archivedCount: 1 } },
    ]);

    await setArchived("a", false);
    expect(events[1]).toMatchObject({ data: { scene: { archivedAt: null }, archivedCount: 0 } });
  });

  it("does not stop the takes of a scene, which can still be opened", async () => {
    addScene(db, "a", 1);
    await runAll("a");
    await setArchived("a", true);

    held.started[0]!.succeed();

    await vi.waitFor(() => expect(takesOf("a")[0]!.status).toBe("done"));
    expect((await app.inject("/api/scenes/a")).statusCode).toBe(200);
    expect((await runAll("a")).statusCode).toBe(202);
  });

  it("answers a wrong request in the usual format", async () => {
    addSceneAt("a", at(1));

    expect((await setArchived("none", true)).statusCode).toBe(404);
    const response = await setArchived("a", "yes");
    expect(response.statusCode).toBe(400);
    expect(response.json().error.fields.archived).toMatch(/[а-яіїє]/i);
  });
});

describe("deleting a scene", () => {
  it("removes its shots, takes and images, whatever its takes are doing, and nothing else", async () => {
    let answer: (response: Response) => void = () => {};
    addScene(db, "kept", 2);
    addScene(db, "gone", 6);
    await runAll("kept");
    held.started[0]!.succeed();
    held.started[1]!.succeed();
    // Not the files: an image is on disk before its take is done and frees the slot.
    await vi.waitFor(() =>
      expect(takesOf("kept").map((take) => take.status)).toEqual(["done", "done"]),
    );
    const keptFiles = files();

    await runAll("gone");
    const [first, second] = held.started.slice(2);
    first!.succeed();
    second!.fail(new GenerationError("Причина"));
    await vi.waitFor(() => expect(held.started).toHaveLength(7));
    // An interrupted server may leave the image of a take that failed later.
    writeFileSync(path.join(dir, `${takesOf("gone")[1]!.id}.png`), "stray");
    expect(files()).toHaveLength(4);
    const waitingFetch = vi.fn<typeof fetch>(() => new Promise((resolve) => (answer = resolve)));
    fetchImage = waitingFetch;
    held.started[4]!.succeed();
    await vi.waitFor(() => expect(waitingFetch).toHaveBeenCalled());
    expect(takesOf("gone").map((take) => take.status)).toEqual([
      "done", "error", "generating", "generating", "generating", "queued",
    ]);
    addScene(db, "later", 1);
    await runAll("later");
    events.length = 0;

    const response = await remove("gone");

    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");
    expect(files()).toEqual(keptFiles);
    expect(events).toMatchObject([
      { type: "queue.updated", data: { items: [{ sceneId: "later", status: "queued" }] } },
      { type: "scene.deleted", data: { sceneId: "gone", archivedCount: 0 } },
    ]);

    // The slots are free only when the cancelled work has really ended.
    expect(held.started).toHaveLength(7);
    fetchImage = async () => picture();
    answer(picture());
    held.started[5]!.succeed();
    held.started[6]!.succeed();
    await cancelledTakesEnd(3);

    expect(held.started).toHaveLength(8);
    expect(held.maxRunning()).toBe(3);
    expect(files()).toEqual(keptFiles);
    expect(db.prepare("SELECT DISTINCT scene_id FROM shots ORDER BY 1").pluck().all()).toEqual([
      "kept",
      "later",
    ]);
    expect(db.prepare("SELECT COUNT(*) FROM takes").pluck().get()).toBe(3);
    expect(takesOf("kept").map((take) => take.status)).toEqual(["done", "done"]);
    expect(events.every((e) => e.type !== "shot.updated" || e.data.sceneId === "later")).toBe(true);
  });

  /** The model answers only when told to, even after the request is cancelled. */
  async function startBreakdown() {
    let answer: (text: string) => void = () => {};
    let signal: AbortSignal | undefined;
    generate = (request) => {
      signal = request.signal;
      return new Promise((resolve) => (answer = resolve));
    };

    const payload = { sourceText: ROOFTOP_SCENE };
    const created = await app.inject({ method: "POST", url: "/api/scenes", payload });
    events.length = 0;

    return {
      id: created.json().scene.id as string,
      signal: signal!,
      succeed: () => answer(toAnswer(validShots())),
      ended: settle,
    };
  }

  it("leaves the queued and generating takes of other scenes alone", async () => {
    addScene(db, "gone", 1);
    addScene(db, "kept", 4);
    await runAll("gone");
    await runAll("kept");
    expect(takesOf("kept").map((take) => take.status)).toEqual([
      "generating", "generating", "queued", "queued",
    ]);

    await remove("gone");
    expect(held.started.map((generation) => generation.signal.aborted)).toEqual([true, false, false]);

    for (let i = 0; i < 5; i += 1) {
      await vi.waitFor(() => expect(held.started.length).toBeGreaterThan(i));
      held.started[i]!.succeed();
    }
    await vi.waitFor(() =>
      expect(takesOf("kept").map((take) => take.status)).toEqual(Array(4).fill("done")),
    );
    expect(files()).toEqual(takesOf("kept").map((take) => `${take.id}.jpg`).sort());
  });

  it.each([
    ["a breakdown", startBreakdown],
    [
      "a generation",
      async () => {
        addScene(db, "a", 1);
        await runAll("a");
        const [{ signal, succeed }] = held.started as [(typeof held.started)[0]];
        events.length = 0;
        return { id: "a", signal, succeed, ended: () => cancelledTakesEnd(1) };
      },
    ],
  ])("cancels %s before a result can arrive for the deleted row", async (_case, start) => {
    const { id, signal, succeed, ended } = await start();
    let cancelledInTime: boolean | undefined;
    // Runs as soon as the code that deletes the row pauses for the first time.
    const resultArrives = () => {
      cancelledInTime = signal.aborted;
      succeed();
    };
    db.function("row_deleted", () => {
      queueMicrotask(resultArrives);
      return null;
    });
    db.exec("CREATE TRIGGER watch AFTER DELETE ON scenes BEGIN SELECT row_deleted(); END");

    expect((await remove(id)).statusCode).toBe(204);
    await ended();

    expect(cancelledInTime).toBe(true);
    expect(files()).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) FROM shots").pluck().get()).toBe(0);
    expect(events.at(-1)?.type).not.toBe("shot.updated");
  });

  it("cancels a running breakdown, and a late answer changes nothing", async () => {
    const { id, signal, succeed } = await startBreakdown();

    expect((await remove(id)).statusCode).toBe(204);
    expect(signal.aborted).toBe(true);
    succeed();
    await settle();

    expect(db.prepare("SELECT COUNT(*) FROM scenes").pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM shots").pluck().get()).toBe(0);
    expect(events.map((event) => event.type)).toEqual(["queue.updated", "scene.deleted"]);
  });

  it("cancels nothing when the scene could not be deleted", async () => {
    const breakdown = await startBreakdown();
    addScene(db, "a", 1);
    await runAll("a");
    db.exec(`CREATE TRIGGER broken BEFORE DELETE ON scenes BEGIN SELECT RAISE(ABORT, 'x'); END`);

    expect((await remove(breakdown.id)).statusCode).toBe(500);
    expect((await remove("a")).statusCode).toBe(500);
    breakdown.succeed();
    held.started[0]!.succeed();

    await vi.waitFor(() => expect(getScene(db, breakdown.id)!.breakdownStatus).toBe("ready"));
    await vi.waitFor(() => expect(takesOf("a")[0]!.status).toBe("done"));
    expect(files()).toEqual([`${takesOf("a")[0]!.id}.jpg`]);
  });

  it("succeeds even if an image cannot be removed", async () => {
    addScene(db, "a", 1);
    await runAll("a");
    mkdirSync(path.join(dir, `${takesOf("a")[0]!.id}.jpg`));

    expect((await remove("a")).statusCode).toBe(204);
  });

  it("answers 404 for a repeat and works in the archive", async () => {
    const id = createScene(db, "x");
    await setArchived(id, true);

    expect((await remove(id)).statusCode).toBe(204);
    expect(events.at(-1)).toMatchObject({ type: "scene.deleted", data: { archivedCount: 0 } });

    const repeated = await remove(id);
    expect(repeated.statusCode).toBe(404);
    expect(repeated.json().error).toEqual({ code: "not_found", message: "Сцену не знайдено" });
  });
});

describe("POST /api/scenes with a wrong body", () => {
  it.each<[string, object | undefined]>([
    ["no text", {}],
    ["a text that is not a string", { sourceText: 5 }],
    ["an extra field", { sourceText: "x", extra: 1 }],
    ["no body", undefined],
    ["a list", []],
  ])("answers in Ukrainian and saves nothing: %s", async (_case, payload) => {
    const response = await app.inject({ method: "POST", url: "/api/scenes", payload });

    expect(response.statusCode).toBe(400);
    const { code, fields } = response.json().error;
    expect(code).toBe("validation_error");
    for (const message of Object.values(fields)) expect(message).toMatch(/^[А-ЯІЇЄ]/);
    expect(db.prepare("SELECT COUNT(*) FROM scenes").pluck().get()).toBe(0);
  });
});
