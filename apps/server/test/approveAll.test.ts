import {
  type ApprovalPair,
  approveAllResultSchema,
  type ServerEvent,
  undoApprovalsResultSchema,
} from "@storyboard/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { EventBus } from "../src/events/bus.ts";
import { buildImagePrompt } from "../src/generation/prompt.ts";
import { listCharacters } from "../src/repositories/characters.ts";
import { readShotView } from "../src/shots/views.ts";
import { addScene, heldGenerator, noImages } from "./fixtures/generation.ts";

let db: Db;
let app: ReturnType<typeof buildApp>;
let held: ReturnType<typeof heldGenerator>;
let events: ServerEvent[];
let shots: string[];

beforeEach(() => {
  db = openDb(":memory:");
  held = heldGenerator();
  events = [];
  vi.spyOn(EventBus.prototype, "publish").mockImplementation((event) => {
    events.push(event);
  });
  app = buildApp({
    db,
    llm: { generate: () => Promise.reject(new Error("Unexpected LLM request")) },
    llmConfigured: true,
    imageGenerator: held.generator,
    images: noImages,
    logLevel: "silent",
  });
  shots = addScene(db, "a", 4);
});

afterEach(async () => {
  vi.restoreAllMocks();
  held.endWhenCancelled();
  await app.close();
  db.close();
});

let seq = 0;
/** A take in the given state; finished and of the current version by default. */
function addTake(shotId: string, { status = "done", version = 1 } = {}): ApprovalPair {
  const takeId = `take-${++seq}`;
  db.prepare(
    `INSERT INTO takes (id, shot_id, shot_version, status, prompt, seed, created_at)
     VALUES (?, ?, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z')`,
  ).run(takeId, shotId, version, status, currentPrompt(shotId), takeId);

  return { shotId, takeId };
}

function currentPrompt(shotId: string): string {
  const shot = readShotView(db, shotId)!;
  return buildImagePrompt(shot, listCharacters(db));
}

const approveAll = (approvals: unknown, sceneId = "a") =>
  app.inject({ method: "POST", url: `/api/scenes/${sceneId}/approvals`, payload: { approvals } });
const undo = (approvals: unknown, sceneId = "a") =>
  app.inject({
    method: "POST",
    url: `/api/scenes/${sceneId}/approvals/undo`,
    payload: { approvals },
  });
const approveOne = ({ shotId, takeId }: ApprovalPair) =>
  app.inject({ method: "PUT", url: `/api/shots/${shotId}/approval`, payload: { takeId } });
const approvedTakes = () => shots.map((id) => readShotView(db, id)!.approvedTakeId);

describe("approving all", () => {
  it("approves exactly the takes that the page shows", async () => {
    const shown = addTake(shots[0]!);
    addTake(shots[0]!);
    const second = addTake(shots[1]!);

    const response = await approveAll([shown, second]);

    expect(response.statusCode).toBe(200);
    expect(approveAllResultSchema.parse(response.json())).toEqual({
      approved: [shown, second],
      skipped: [],
    });
    expect(approvedTakes()).toEqual([shown.takeId, second.takeId, null, null]);
  });

  it("skips what cannot be approved now, and approves the rest", async () => {
    const [foreignShot] = addScene(db, "b", 1);
    const good = addTake(shots[0]!);
    const stale = addTake(shots[1]!);
    await app.inject({
      method: "PATCH",
      url: `/api/shots/${shots[1]}`,
      payload: { action: "Нова дія" },
    });
    const beforeFailure = addTake(shots[2]!);
    const failed = addTake(shots[2]!, { status: "error" });
    const ofAnotherShot = { shotId: shots[3]!, takeId: good.takeId };
    const ofAnotherScene = addTake(foreignShot!);

    const pairs = [ofAnotherScene, stale, beforeFailure, failed, ofAnotherShot, good];
    const { approved, skipped } = (await approveAll(pairs)).json();

    expect(approved).toEqual([good]);
    expect(skipped).toEqual([
      { ...ofAnotherScene, reason: "shot_not_found" },
      { ...stale, reason: "stale" },
      { ...beforeFailure, reason: "last_take_failed" },
      { ...failed, reason: "last_take_failed" },
      { ...ofAnotherShot, reason: "take_not_found" },
    ]);
    expect(approvedTakes()).toEqual([good.takeId, null, null, null]);
    expect(readShotView(db, foreignShot!)!.approvedTakeId).toBeNull();
  });

  it("skips a shot that started generating after the page was read, until it ends", async () => {
    const shown = [addTake(shots[0]!), addTake(shots[1]!)];
    await app.inject({ method: "POST", url: `/api/shots/${shots[0]}/takes` });

    expect((await approveAll(shown)).json()).toEqual({
      approved: [shown[1]],
      skipped: [{ ...shown[0], reason: "active_take" }],
    });

    held.started[0]!.succeed();
    await vi.waitFor(() => expect(readShotView(db, shots[0]!)!.takes.at(-1)!.status).toBe("done"));
    expect((await approveAll(shown)).json().approved).toEqual([shown[0]]);
  });

  it("skips a shot with issues, which can still be approved by hand", async () => {
    const pair = addTake(shots[0]!);
    db.prepare("UPDATE shots SET duration = 60 WHERE id = ?").run(pair.shotId);

    expect((await approveAll([pair])).json().skipped).toEqual([{ ...pair, reason: "has_issues" }]);
    expect((await approveOne(pair)).statusCode).toBe(200);
  });

  it("does not move an approval, also when the list names a shot twice", async () => {
    const chosen = addTake(shots[0]!);
    const other = addTake(shots[0]!);
    const first = addTake(shots[1]!);
    const second = addTake(shots[1]!);
    await approveOne(chosen);

    const { approved, skipped } = (await approveAll([other, first, second])).json();

    expect(approved).toEqual([first]);
    expect(skipped).toEqual([
      { ...other, reason: "already_approved" },
      { ...second, reason: "already_approved" },
    ]);
    expect(approvedTakes()).toEqual([chosen.takeId, first.takeId, null, null]);
  });

  it("sends one event per approved shot, each with the final progress", async () => {
    const pairs = [addTake(shots[0]!), addTake(shots[1]!)];
    const skipped = addTake(shots[2]!, { status: "error" });
    events.length = 0;

    await approveAll([...pairs, skipped]);

    const progress = { approved: 2, total: 4 };
    expect(events).toMatchObject(
      pairs.map(({ shotId, takeId }) => ({
        type: "shot.updated",
        data: { sceneId: "a", shot: { id: shotId, approvedTakeId: takeId }, progress },
      })),
    );
  });

  it("saves all or nothing", async () => {
    const pairs = [addTake(shots[0]!), addTake(shots[1]!)];
    db.exec(`CREATE TRIGGER broken BEFORE UPDATE ON shots WHEN NEW.id = '${shots[1]}'
             BEGIN SELECT RAISE(ABORT, 'x'); END`);
    events.length = 0;

    expect((await approveAll(pairs)).statusCode).toBe(500);

    expect(approvedTakes()).toEqual([null, null, null, null]);
    expect(events).toEqual([]);
  });

  it("refuses a wrong body and an unknown scene, and accepts an empty list", async () => {
    for (const body of [undefined, "x", [{ shotId: shots[0] }], [{ shotId: "", takeId: "x" }]]) {
      expect((await approveAll(body)).statusCode).toBe(400);
      expect((await undo(body)).statusCode).toBe(400);
    }
    expect((await approveAll([], "none")).statusCode).toBe(404);
    expect((await undo([], "none")).statusCode).toBe(404);
    expect((await approveAll([])).json()).toEqual({ approved: [], skipped: [] });
  });
});

describe("undoing it", () => {
  it("removes the approvals of that answer and leaves the earlier ones", async () => {
    const earlier = addTake(shots[0]!);
    await approveOne(earlier);
    const pairs = [addTake(shots[1]!), addTake(shots[2]!)];
    const { approved } = (await approveAll([earlier, ...pairs])).json();
    events.length = 0;

    const response = await undo(approved);

    expect(undoApprovalsResultSchema.parse(response.json())).toEqual({
      shotIds: [shots[1], shots[2]],
    });
    expect(approvedTakes()).toEqual([earlier.takeId, null, null, null]);
    const progress = { approved: 1, total: 4 };
    expect(events).toMatchObject([
      { type: "shot.updated", data: { shot: { id: shots[1] }, progress } },
      { type: "shot.updated", data: { shot: { id: shots[2] }, progress } },
    ]);
  });

  it("does not touch a later choice, a removed approval or another scene", async () => {
    const [foreignShot] = addScene(db, "b", 1);
    const foreign = addTake(foreignShot!);
    await approveOne(foreign);
    const pairs = [addTake(shots[0]!), addTake(shots[1]!)];
    const { approved } = (await approveAll(pairs)).json();
    const later = addTake(shots[0]!);
    await approveOne(later);
    await app.inject({ method: "DELETE", url: `/api/shots/${shots[1]}/approval` });
    events.length = 0;

    const response = await undo([...approved, foreign]);

    expect(response.json()).toEqual({ shotIds: [] });
    expect(approvedTakes()).toEqual([later.takeId, null, null, null]);
    expect(readShotView(db, foreignShot!)!.approvedTakeId).toBe(foreign.takeId);
    expect(events).toEqual([]);
  });

  it("outdates a picture with an old look, as a single removal does", async () => {
    const pairs = [addTake(shots[0]!), addTake(shots[1]!)];
    const { approved } = (await approveAll(pairs)).json();
    const [character] = readShotView(db, shots[0]!)!.characters;
    await app.inject({
      method: "PATCH",
      url: `/api/characters/${character}`,
      payload: { look: "short grey hair" },
    });

    await undo(approved);

    expect(readShotView(db, shots[0]!)).toMatchObject({ version: 2, approvedTakeId: null });
    expect((await approveAll(pairs)).json().skipped).toMatchObject([
      { reason: "stale" },
      { reason: "stale" },
    ]);
  });
});
