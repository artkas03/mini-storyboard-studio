import { type Queue, queueSchema, type ServerEvent } from "@storyboard/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { EventBus } from "../src/events/bus.ts";
import { addScene, heldGenerator, noImages } from "./fixtures/generation.ts";

let db: Db;
let app: ReturnType<typeof buildApp>;
let held: ReturnType<typeof heldGenerator>;
let events: ServerEvent[];

beforeEach(async () => {
  db = openDb(":memory:");
  events = [];
  vi.spyOn(EventBus.prototype, "publish").mockImplementation((event) => void events.push(event));
  startApp();

  // Takes 1, 2 and 3 are generating, 4 to 7 wait. The two scenes share the queue.
  addScene(db, "a", 5);
  addScene(db, "b", 2);
  await runAll("a");
  await runAll("b");
  events.length = 0;
});

afterEach(async () => {
  await stopApp();
  db.close();
  vi.restoreAllMocks();
});

function startApp(): void {
  held = heldGenerator();
  app = buildApp({
    db,
    llm: { generate: () => Promise.reject(new Error("Unexpected LLM request")) },
    llmConfigured: true,
    imageGenerator: held.generator,
    images: noImages,
    logLevel: "silent",
  });
}

async function stopApp(): Promise<void> {
  held.endWhenCancelled();
  await app.close();
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

const runAll = (sceneId: string) =>
  app.inject({ method: "POST", url: `/api/scenes/${sceneId}/takes` });

const post = (takeId: string, payload: object) =>
  app.inject({ method: "POST", url: `/api/takes/${takeId}/move`, payload });

/** Takes are named by the order in which they were made, from 1. */
const idOf = (n: number) =>
  db.prepare("SELECT id FROM takes WHERE seq = ?").pluck().get(n) as string;
const move = (n: number, after: number | null) =>
  post(idOf(n), { afterTakeId: after === null ? null : idOf(after) });

const numberOf = (column: "id" | "seed", value: string) =>
  db.prepare(`SELECT seq FROM takes WHERE ${column} = ?`).pluck().get(value) as number;
const numbers = ({ items }: Queue) => items.map((item) => numberOf("id", item.takeId));
const queue = async () => (await app.inject("/api/queue")).json() as Queue;
const started = () => held.started.map((generation) => numberOf("seed", generation.seed));

describe("moving a waiting take", () => {
  it.each<[string, number, number | null, number[]]>([
    ["first", 6, null, [6, 4, 5, 7]],
    ["to the middle, down", 4, 5, [5, 4, 6, 7]],
    ["to the middle, up", 7, 4, [4, 7, 5, 6]],
    ["last", 4, 7, [5, 6, 7, 4]],
  ])("puts it %s and tells everyone once", async (_case, taken, after, waiting) => {
    const response = await move(taken, after);

    expect(response.statusCode).toBe(200);
    const answer = queueSchema.parse(response.json());
    expect(numbers(answer)).toEqual([1, 2, 3, ...waiting]);
    expect(await queue()).toEqual(answer);
    expect(events).toEqual([{ type: "queue.updated", data: answer }]);
  });

  it.each<[string, number, number | null]>([
    ["the first one is put first", 4, null],
    ["it already follows that take", 6, 5],
    ["it is first, and that take is running", 4, 2],
  ])("announces nothing when %s", async (_case, taken, after) => {
    const before = await queue();

    const response = await move(taken, after);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(before);
    expect(events).toEqual([]);
  });

  it("puts it first when the other take has started or ended meanwhile", async () => {
    expect(numbers((await move(6, 1)).json())).toEqual([1, 2, 3, 6, 4, 5, 7]);

    held.started[0]!.succeed();
    await settle();
    expect(numbers((await move(7, 1)).json())).toEqual([2, 3, 6, 7, 4, 5]);
  });

  it("decides what starts next, and every take runs once, 3 at a time", async () => {
    await move(7, null);
    await move(4, 6);

    for (let i = 0; i < 7; i += 1) {
      held.started[i]!.succeed();
      await settle();
    }

    expect(started()).toEqual([1, 2, 3, 7, 5, 6, 4]);
    expect(held.maxRunning()).toBe(3);
    expect((await queue()).items).toEqual([]);
  });
});

describe("a move that is not possible", () => {
  async function expectRefusal(request: ReturnType<typeof post>, status: number, code: string) {
    const before = numbers(await queue());

    const response = await request;

    expect(response.statusCode).toBe(status);
    expect(response.json().error.code).toBe(code);
    expect(numbers(await queue())).toEqual(before);
    expect(events).toEqual([]);
  }

  it("is refused for a take that has started or ended", async () => {
    await expectRefusal(move(2, 5), 409, "conflict");

    held.started[0]!.succeed();
    await settle();
    events.length = 0;
    await expectRefusal(move(1, null), 409, "conflict");
    await expectRefusal(move(4, null), 409, "conflict");
  });

  it("is refused for unknown takes", async () => {
    await expectRefusal(post("none", { afterTakeId: null }), 404, "not_found");
    await expectRefusal(post(idOf(5), { afterTakeId: "none" }), 404, "not_found");
  });

  it("is refused for a wrong body or a place after itself", async () => {
    await expectRefusal(move(5, 5), 400, "validation_error");
    for (const payload of [{}, { afterTakeId: 5 }, { afterTakeId: "" }, { afterTakeId: null, x: 1 }]) {
      await expectRefusal(post(idOf(5), payload), 400, "validation_error");
    }
  });
});

describe("the order after moves", () => {
  it("puts new takes last, in the order of the shots", async () => {
    await move(4, 7);

    addScene(db, "c", 2);
    await runAll("c");

    expect(numbers(await queue())).toEqual([1, 2, 3, 5, 6, 7, 4, 8, 9]);
  });

  it("puts a new take last even when the last ones were deleted", async () => {
    await move(4, 7);
    await app.inject({ method: "DELETE", url: "/api/scenes/b" });

    addScene(db, "c", 1);
    await runAll("c");

    expect(numbers(await queue())).toEqual([1, 2, 3, 5, 4, 8]);
  });

  it("survives a restart, with interrupted takes before the waiting ones", async () => {
    await move(7, null);
    held.started[1]!.succeed();
    await settle();
    await move(4, 6);
    expect(numbers(await queue())).toEqual([1, 3, 7, 5, 6, 4]);

    await stopApp();
    startApp();

    expect(started()).toEqual([1, 3, 7]);
    expect(numbers(await queue())).toEqual([1, 3, 7, 5, 6, 4]);
  });

  it("is not changed by an edit of a shot whose take waits", async () => {
    await move(7, 4);
    const shotId = (await queue()).items[4]!.shotId;

    const payload = { action: "Maya stands up" };
    const edited = await app.inject({ method: "PATCH", url: `/api/shots/${shotId}`, payload });

    expect(edited.json()).toMatchObject({ version: 2, takes: [{ shotVersion: 2 }] });
    expect(numbers(await queue())).toEqual([1, 2, 3, 4, 7, 5, 6]);
  });

  it("does not change the order of the takes of one shot", async () => {
    const [item] = (await queue()).items;
    held.started[0]!.succeed();
    await settle();
    await app.inject({ method: "POST", url: `/api/shots/${item!.shotId}/takes` });
    await move(8, null);

    const { shots } = (await app.inject("/api/scenes/a")).json();
    const takes = shots[0].takes as { id: string }[];
    expect(takes.map((take) => numberOf("id", take.id))).toEqual([1, 8]);
  });
});
