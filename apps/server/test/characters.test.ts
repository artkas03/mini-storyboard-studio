import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type Character,
  characterSchema,
  parseDialogue,
  type ServerEvent,
  serverEventSchema,
  type Shot,
  type UpdateCharacter,
} from "@storyboard/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { updateCharacter } from "../src/characters/save.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { SEED_CHARACTERS } from "../src/db/seed.ts";
import { EventBus } from "../src/events/bus.ts";
import { listCharacters } from "../src/repositories/characters.ts";
import { insertShots, listShots } from "../src/repositories/shots.ts";
import { readShotViews } from "../src/shots/views.ts";
import { addScene, heldGenerator, noImages } from "./fixtures/generation.ts";
import { ROOFTOP_SCENE, toAnswer, validShots } from "./fixtures/rooftop.ts";

const NEW_LOOK = "35, short red hair";
const ANNA = { name: "Anna", look: "40, grey hair", outfit: "black coat" };

let db: Db;
let app: ReturnType<typeof buildApp>;
let held: ReturnType<typeof heldGenerator>;
let events: ServerEvent[];
let llmRequests: string[];

beforeEach(() => {
  db = openDb(":memory:");
  held = heldGenerator();
  events = [];
  llmRequests = [];
  vi.spyOn(EventBus.prototype, "publish").mockImplementation((event) => {
    events.push(serverEventSchema.parse(event));
  });

  app = buildApp({
    db,
    llm: {
      generate: async (request) => {
        llmRequests.push(JSON.stringify(request));
        return toAnswer(validShots());
      },
    },
    llmConfigured: true,
    imageGenerator: held.generator,
    images: noImages,
    logLevel: "silent",
  });
  events.length = 0;
});

afterEach(async () => {
  held.endWhenCancelled();
  await app.close();
  db.close();
  vi.restoreAllMocks();
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

const list = async () => (await app.inject("/api/characters")).json() as Character[];
const create = (payload: object) =>
  app.inject({ method: "POST", url: "/api/characters", payload });
const update = (id: string, payload: UpdateCharacter | object) =>
  app.inject({ method: "PATCH", url: `/api/characters/${id}`, payload });

const runAll = async (sceneId: string) =>
  (await app.inject({ method: "POST", url: `/api/scenes/${sceneId}/takes` })).json().shotIds;
const runShot = (shotId: string) =>
  app.inject({ method: "POST", url: `/api/shots/${shotId}/takes` });
const approve = (shotId: string, takeId: string) =>
  app.inject({ method: "PUT", url: `/api/shots/${shotId}/approval`, payload: { takeId } });

const shotOf = (sceneId: string, n: number) => readShotViews(db, sceneId)[n - 1]!;
const versions = (sceneId: string) => listShots(db, sceneId).map((shot) => shot.version);
const eventTypes = () => events.map((event) => event.type);

async function finish(index: number): Promise<void> {
  held.started[index]!.succeed();
  await settle();
}

/** The second shot of the scene shows only Claire. */
function addClaireShot(sceneId: string): void {
  const [shot] = listShots(db, sceneId) as [Shot];
  const draft = { ...shot, characters: ["claire"], outfits: { claire: "grey suit" } };

  db.prepare("INSERT INTO scenes (id, title, source_text, created_at) VALUES ('tmp', '', '', '')").run();
  insertShots(db, "tmp", [{ draft, textIssues: [], limitIssues: [] }]);
  db.prepare("UPDATE shots SET scene_id = ?, n = 2 WHERE scene_id = 'tmp'").run(sceneId);
  db.prepare("DELETE FROM scenes WHERE id = 'tmp'").run();
}

describe("creating a character", () => {
  it("adds it to the end of the shared list and tells everyone", async () => {
    const response = await create(ANNA);

    expect(response.statusCode).toBe(201);
    const character = characterSchema.parse(response.json());
    expect(character).toEqual({ id: expect.any(String), ...ANNA });
    expect(await list()).toEqual([...SEED_CHARACTERS, character]);
    expect(events).toEqual([
      { type: "characters.updated", data: { characters: await list() } },
    ]);
  });

  it("writes every text in one line", async () => {
    const response = await create({ name: "  Anna \t Lee ", look: "40,\n grey  hair", outfit: " coat " });

    expect(response.json()).toMatchObject({ name: "Anna Lee", look: "40, grey hair", outfit: "coat" });
  });

  it("offers it to the next breakdown and to an edited shot, dressed by default", async () => {
    const { id } = (await create(ANNA)).json();
    const [shotId] = addScene(db, "a", 1);

    const payload = { characters: ["maya", id] };
    await app.inject({ method: "PATCH", url: `/api/shots/${shotId}`, payload });
    await app.inject({ method: "POST", url: "/api/scenes", payload: { sourceText: ROOFTOP_SCENE } });

    expect(shotOf("a", 1).outfits[id]).toBe(ANNA.outfit);
    expect(llmRequests[0]).toContain(ANNA.look);
  });
});

describe("a name", () => {
  it.each([
    ["case", "Anna", "ANNA"],
    ["case in Cyrillic", "Їжак Ґалаґан", "їжак ґАЛАҐАН"],
    ["spaces", "Anna Lee", "  anna   lee "],
    ["apostrophes", "Мар'яна", "мар’яна"],
    ["the way a letter is stored", "Йосип", "Йосип".normalize("NFD")],
  ])("is taken whatever the %s", async (_case, name, same) => {
    await create({ ...ANNA, name });
    events.length = 0;

    for (const response of [await create({ ...ANNA, name: same }), await update("maya", { name: same })]) {
      expect(response.statusCode).toBe(409);
      expect(response.json().error).toEqual({
        code: "conflict",
        message: "Персонаж з таким іменем уже є",
        fields: { name: "Персонаж з таким іменем уже є" },
      });
    }
    expect(await list()).toHaveLength(3);
    expect(events).toEqual([]);
  });

  it("can be written differently by its own character, and is free after a rename", async () => {
    expect((await update("maya", { name: "MAYA" })).json().name).toBe("MAYA");
    expect((await update("maya", { name: "Anna" })).statusCode).toBe(200);
    expect((await create({ ...ANNA, name: "Maya" })).statusCode).toBe(201);
  });

  it.each(["Я", "Anna-Maria", "Dr. O'Neil", "Мар’яна", "D‘Arc", "Robot 2", "Marta.", "x".repeat(40)])(
    "that is accepted is recognised as a speaker: %s",
    async (name) => {
      const character = (await create({ ...ANNA, name })).json() as Character;
      expect(character.name).toBe(name);

      for (const cue of [`${name}: Hello.`, `${name.toUpperCase()}\nHello.`]) {
        expect(parseDialogue(cue, [character])).toEqual([
          { speaker: character.id, paragraphs: ["Hello."] },
        ]);
      }
    },
  );
});

describe("a name with a letter stored as two characters", () => {
  it("is accepted and saved in the usual form", async () => {
    const response = await create({ ...ANNA, name: "Йосип".normalize("NFD") });

    expect(response.statusCode).toBe(201);
    expect(response.json().name).toBe("Йосип".normalize("NFC"));
  });
});

describe("a wrong request", () => {
  it.each<[string, object, string]>([
    ["no name", { look: "x", outfit: "x" }, "name"],
    ["an empty name", { ...ANNA, name: "  " }, "name"],
    ["a long name", { ...ANNA, name: "x".repeat(41) }, "name"],
    ["a name with brackets", { ...ANNA, name: "Аня (мала)" }, "name"],
    ["a name with a colon", { ...ANNA, name: "Anna: hi" }, "name"],
    ["a name from a digit", { ...ANNA, name: "2 Anna" }, "name"],
    ["an empty look", { ...ANNA, look: "\n" }, "look"],
    ["a long look", { ...ANNA, look: "x".repeat(301) }, "look"],
    ["an outfit that is not a string", { ...ANNA, outfit: null }, "outfit"],
    ["a long outfit", { ...ANNA, outfit: "x".repeat(301) }, "outfit"],
  ])("names the field in Ukrainian: %s", async (_case, payload, field) => {
    const response = await create(payload);

    expect(response.statusCode).toBe(400);
    const { code, fields } = response.json().error;
    expect(code).toBe("validation_error");
    expect(Object.keys(fields)).toEqual([field]);
    expect(fields[field]).toMatch(/^[А-ЯІЇЄ]/);
    expect(await list()).toHaveLength(2);
  });

  it("changes nothing in an existing character", async () => {
    for (const payload of [{}, { id: "x" }, { look: "" }, { name: "Аня (мала)" }]) {
      expect((await update("maya", payload)).statusCode).toBe(400);
    }
    expect((await update("none", { look: NEW_LOOK })).statusCode).toBe(404);

    expect(await list()).toEqual(SEED_CHARACTERS);
    expect(events).toEqual([]);
  });
});

describe("changing a character", () => {
  it("changes only the given fields and is announced once", async () => {
    const response = await update("maya", { outfit: "blue coat" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ...SEED_CHARACTERS[0], outfit: "blue coat" });
    expect(await list()).toEqual([response.json(), SEED_CHARACTERS[1]]);
    expect(eventTypes()).toEqual(["characters.updated"]);
  });

  it("is silent and outdates nothing when everything stays the same", async () => {
    addScene(db, "a", 1);

    const response = await update("maya", { ...SEED_CHARACTERS[0], id: undefined });

    expect(response.json()).toEqual(SEED_CHARACTERS[0]);
    expect(versions("a")).toEqual([1]);
    expect(events).toEqual([]);
  });

  it("survives a restart, which must not bring the first characters back", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "storyboard-characters-"));
    const file = path.join(dir, "test.db");

    const before = openDb(file);
    updateCharacter(before, "maya", { name: "Anna", look: NEW_LOOK });
    const changed = listCharacters(before);
    before.close();

    const after = openDb(file);
    expect(listCharacters(after)).toEqual(changed);
    after.close();
    rmSync(dir, { recursive: true });
  });
});

describe("a new name or outfit", () => {
  it("leaves shots, takes and approvals as they are when only the outfit is new", async () => {
    addScene(db, "a", 5);
    await runAll("a");
    await finish(0);
    const { id, takes } = shotOf("a", 1);
    await approve(id, takes[0]!.id);
    const before = readShotViews(db, "a");
    events.length = 0;

    await update("maya", { outfit: "blue coat" });

    expect(readShotViews(db, "a")).toEqual(before);
    expect(eventTypes()).toEqual(["characters.updated"]);
  });

  it("changes only the prompt of waiting takes when the name is new", async () => {
    addScene(db, "a", 5);
    await runAll("a");
    await finish(0);
    const { id, takes } = shotOf("a", 1);
    await approve(id, takes[0]!.id);
    const before = readShotViews(db, "a");
    events.length = 0;

    await update("maya", { name: "Anna" });

    const after = readShotViews(db, "a");
    expect(after.slice(0, 4)).toEqual(before.slice(0, 4));
    const prompt = before[4]!.takes[0]!.prompt.replace(/^Maya:/, "Anna:");
    expect(after[4]).toEqual({ ...before[4], takes: [{ ...before[4]!.takes[0], prompt }] });
    expect(prompt).toContain("Anna: 28");
    expect(eventTypes()).toEqual(["characters.updated", "shot.updated"]);
  });

  it("keeps the jacket that Maya puts on in the scene", async () => {
    const payload = { sourceText: ROOFTOP_SCENE };
    const { id } = (await app.inject({ method: "POST", url: "/api/scenes", payload })).json().scene;
    await vi.waitFor(() => expect(listShots(db, id).length).toBeGreaterThan(0));
    const outfits = listShots(db, id).map((shot) => shot.outfits);
    expect(outfits.at(-1)!.maya).toContain("jacket");

    await update("maya", { outfit: "blue coat" });
    await runAll(id);

    expect(listShots(db, id).map((shot) => shot.outfits)).toEqual(outfits);
    const prompts = readShotViews(db, id).map((shot) => shot.takes[0]!.prompt);
    expect(prompts.at(-1)).toContain("jacket");
    expect(prompts.join()).not.toContain("blue coat");
  });

  it("uses the new name in new takes", async () => {
    addScene(db, "a", 1);
    await update("maya", { name: "Anna" });

    await runAll("a");

    expect(held.started[0]!.prompt).toContain("Anna: 28, long dark wavy hair");
  });
});

describe("a new look", () => {
  it("outdates shots with the character in every scene, but not the approved ones", async () => {
    addScene(db, "a", 2);
    addScene(db, "old", 1);
    addClaireShot("old");
    await runAll("a");
    for (const index of [0, 1]) await finish(index);
    await runAll("old");
    for (const index of [2, 3]) await finish(index);
    await app.inject({ method: "PATCH", url: "/api/scenes/old", payload: { archived: true } });
    const approved = shotOf("a", 1);
    await approve(approved.id, approved.takes[0]!.id);
    events.length = 0;

    await update("maya", { look: NEW_LOOK });

    expect(versions("a")).toEqual([1, 2]);
    expect(versions("old")).toEqual([2, 1]);
    expect(shotOf("a", 1).approvedTakeId).toBe(approved.takes[0]!.id);
    expect(shotOf("a", 2).takes).toMatchObject([{ status: "done", shotVersion: 1 }]);

    const [first, ...rest] = events;
    expect(first!.type).toBe("characters.updated");
    const announced = rest.map((e) => (e.type === "shot.updated" ? e.data.shot : null));
    expect(announced).toHaveLength(2);
    expect(announced).toEqual(expect.arrayContaining([shotOf("a", 2), shotOf("old", 1)]));

    expect(await runAll("a")).toEqual([shotOf("a", 2).id]);
    expect(held.started.at(-1)!.prompt).toContain(`Maya: ${NEW_LOOK}`);
  });

  it("goes into waiting takes, which keep their place, also in an approved shot", async () => {
    const [approvedId] = addScene(db, "a", 1) as [string];
    await runAll("a");
    await finish(0);
    await approve(approvedId, shotOf("a", 1).takes[0]!.id);
    addScene(db, "b", 4);
    await runAll("b");
    await runShot(approvedId);
    const queue = (await app.inject("/api/queue")).json();
    events.length = 0;

    await update("maya", { look: NEW_LOOK });

    expect((await app.inject("/api/queue")).json()).toEqual(queue);
    const approved = shotOf("a", 1);
    expect(approved).toMatchObject({ version: 1, approvedTakeId: approved.takes[0]!.id });
    expect(approved.takes[1]).toMatchObject({ status: "queued", shotVersion: 1 });
    expect(shotOf("b", 4).takes[0]).toMatchObject({ status: "queued", shotVersion: 2 });
    for (const take of [approved.takes[1], shotOf("b", 4).takes[0]]) {
      expect(take!.prompt).toContain(NEW_LOOK);
    }
    // One event per shot, although a waiting take and an old version are two reasons.
    expect(eventTypes().filter((type) => type === "shot.updated")).toHaveLength(5);
  });

  it("makes a generating take arrive outdated", async () => {
    addScene(db, "a", 1);
    await runAll("a");

    await update("maya", { look: NEW_LOOK });
    await finish(0);

    const shot = shotOf("a", 1);
    expect(shot).toMatchObject({ version: 2, takes: [{ status: "done", shotVersion: 1 }] });
    expect((await approve(shot.id, shot.takes[0]!.id)).statusCode).toBe(409);
  });

  it("is not saved at all when a part of the change fails", async () => {
    addScene(db, "a", 4);
    await runAll("a");
    const before = readShotViews(db, "a");
    events.length = 0;
    db.exec(`CREATE TRIGGER broken BEFORE UPDATE ON takes BEGIN SELECT RAISE(ABORT, 'x'); END`);

    expect((await update("maya", { look: NEW_LOOK })).statusCode).toBe(500);

    db.exec("DROP TRIGGER broken");
    expect(await list()).toEqual(SEED_CHARACTERS);
    expect(readShotViews(db, "a")).toEqual(before);
    expect(events).toEqual([]);
  });
});

describe("removing an approval", () => {
  const withdraw = (shotId: string) =>
    app.inject({ method: "DELETE", url: `/api/shots/${shotId}/approval` });

  async function approvedShot(): Promise<string> {
    addScene(db, "a", 1);
    await runAll("a");
    await finish(0);
    const { id, takes } = shotOf("a", 1);
    await approve(id, takes[0]!.id);

    return id;
  }

  it("outdates a picture with an old look, so that the shot is generated again", async () => {
    const id = await approvedShot();
    await update("maya", { look: NEW_LOOK });

    const response = await withdraw(id);

    expect(response.json()).toMatchObject({
      version: 2,
      approvedTakeId: null,
      takes: [{ status: "done", shotVersion: 1 }],
    });
    expect(await runAll("a")).toEqual([id]);
  });

  it("keeps the takes that already show the new look", async () => {
    const id = await approvedShot();
    await runShot(id);
    await update("maya", { look: NEW_LOOK });
    await finish(1);
    await runShot(id);
    await finish(2);

    await withdraw(id);

    // The second take was already generating when the look changed.
    const shot = shotOf("a", 1);
    expect(shot.version).toBe(2);
    expect(shot.takes.map((take) => take.shotVersion)).toEqual([1, 1, 2]);
    expect(await runAll("a")).toEqual([]);
    expect((await approve(id, shot.takes[2]!.id)).statusCode).toBe(200);
  });

  it("changes nothing else after a new name or outfit, so it can be approved again", async () => {
    const id = await approvedShot();
    await update("maya", { name: "Anna", outfit: "blue coat" });

    await withdraw(id);

    const shot = shotOf("a", 1);
    expect(shot).toMatchObject({ version: 1, approvedTakeId: null });
    expect((await approve(id, shot.takes[0]!.id)).statusCode).toBe(200);
  });

  it("is not saved when the old look cannot be outdated", async () => {
    const id = await approvedShot();
    await update("maya", { look: NEW_LOOK });
    db.exec(`CREATE TRIGGER broken BEFORE UPDATE OF version ON shots
             BEGIN SELECT RAISE(ABORT, 'x'); END`);

    expect((await withdraw(id)).statusCode).toBe(500);

    expect(shotOf("a", 1).approvedTakeId).not.toBeNull();
  });
});
