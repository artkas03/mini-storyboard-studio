import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  DEFAULT_SETTINGS,
  maxWords,
  countWords,
  parseDialogue,
  type SceneDetail,
} from "@storyboard/shared";
import { ApiError } from "@google/genai";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { checkAnswer } from "../src/breakdown/answer.ts";
import { createGeminiClient, toLlmError } from "../src/breakdown/gemini.ts";
import { type LlmClient, LlmError, type LlmRequest } from "../src/breakdown/llm.ts";
import { BreakdownService } from "../src/breakdown/service.ts";
import { buildSystemPrompt } from "../src/breakdown/prompt.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { SEED_CHARACTERS } from "../src/db/seed.ts";
import { insertModel } from "../src/repositories/models.ts";
import { createScene } from "../src/repositories/scenes.ts";
import { saveSettings } from "../src/repositories/settings.ts";
import {
  DAILY_REQUESTS,
  MINUTE_REQUESTS,
  MINUTE_TOKENS,
  quotaErrorBody,
} from "./fixtures/quotaError.ts";
import { noImages } from "./fixtures/generation.ts";
import { ROOFTOP_SCENE, toAnswer, validShots } from "./fixtures/rooftop.ts";

let db: Db;
let app: ReturnType<typeof buildApp> | undefined;

beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  db.close();
});

function fakeLlm(...replies: (string | Error)[]) {
  const requests: LlmRequest[] = [];
  const client: LlmClient = {
    async generate(request) {
      requests.push(request);
      const reply = replies[requests.length - 1];
      if (reply === undefined) throw new Error("Unexpected LLM request");
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  return { client, requests };
}

function start(llm: LlmClient) {
  app = buildApp({ db, llm, llmConfigured: true, images: noImages, logLevel: "silent" });
  return app;
}

async function settled(id: string): Promise<SceneDetail> {
  return vi.waitFor(async () => {
    const detail = (await app!.inject(`/api/scenes/${id}`)).json() as SceneDetail;
    expect(detail.scene.breakdownStatus).not.toBe("processing");
    return detail;
  });
}

async function split(sourceText = ROOFTOP_SCENE): Promise<SceneDetail> {
  const res = await app!.inject({ method: "POST", url: "/api/scenes", payload: { sourceText } });
  expect(res.statusCode).toBe(202);
  return settled((res.json() as SceneDetail).scene.id);
}

const codes = (detail: SceneDetail) => detail.shots.map((s) => s.issues.map((i) => i.code));

function invalidShots() {
  const shots = validShots();
  shots[2]!.duration = 8;
  shots[7]!.characters.push("waiter");
  return shots;
}

describe("the assignment scene", () => {
  const context = {
    sourceText: ROOFTOP_SCENE,
    characters: SEED_CHARACTERS,
    settings: DEFAULT_SETTINGS,
  };
  const check = (shots: ReturnType<typeof validShots>) => {
    const answer = checkAnswer(toAnswer(shots), context);
    if (!answer.usable) throw new Error(answer.reason);
    return answer;
  };

  it("has a 46-word first speech that needs at least 4 shots", () => {
    const [first] = parseDialogue(ROOFTOP_SCENE, SEED_CHARACTERS);
    expect(countWords(first!.paragraphs[0]!)).toBe(46);
    expect(Math.ceil(46 / maxWords(6, 2.5))).toBe(4);
  });

  it("accepts a correct breakdown", () => {
    expect(check(validShots()).problems).toBe(0);
  });

  it("rejects the first speech in a single shot", () => {
    const shots = validShots();
    const speech = shots
      .splice(2, 4)
      .map((s) => s.line!.text)
      .join(" ");
    shots.splice(2, 0, { ...validShots()[2]!, line: { speaker: "claire", text: speech } });
    const answer = check(shots);
    expect(answer.shots[2]!.limitIssues).toMatchObject([
      { code: "line_too_long", actual: 46, limit: 15 },
    ]);
    expect(answer.problems).toBe(1);
  });

  it("rejects the waiter as a character but not in the action", () => {
    const shots = validShots();
    expect(shots[7]!.action).toMatch(/waiter/);
    shots[7]!.characters.push("waiter");
    expect(check(shots).shots[7]!.limitIssues).toMatchObject([
      { code: "unknown_character", actual: "waiter" },
    ]);
  });

  it("carries outfits into later shots after they change", () => {
    const { shots } = check(validShots());
    expect(shots.at(-1)!.draft.outfits).toEqual({
      maya: "red silk slip dress, Claire's grey jacket",
      claire: "white shirt, grey trousers",
    });
    expect(shots[0]!.draft.outfits).toEqual({ maya: "red silk slip dress" });
  });

  it("accepts character names in any case", () => {
    const shots = validShots();
    shots[6]!.characters = ["MAYA"];
    shots[6]!.line!.speaker = "Maya";
    const answer = check(shots);
    expect(answer.problems).toBe(0);
    expect(answer.shots[6]!.draft.line!.speaker).toBe("maya");
  });

  it("keeps a character once when a shot lists them twice", () => {
    const shots = validShots();
    shots[6]!.characters = ["Maya", "MAYA"];
    const answer = check(shots);
    expect(answer.problems).toBe(0);
    expect(answer.shots[6]!.draft.characters).toEqual(["maya"]);
  });

  it("does not take a name for the id of a renamed character", () => {
    const characters = [
      { ...SEED_CHARACTERS[0]! },
      { ...SEED_CHARACTERS[1]!, name: "Clara" },
      { ...SEED_CHARACTERS[1]!, id: "new-id" },
    ];
    const answer = checkAnswer(toAnswer(validShots()), { ...context, characters });
    if (!answer.usable) throw new Error(answer.reason);
    expect(answer.problems).toBe(0);
    expect(answer.shots[2]!.draft).toMatchObject({
      characters: ["maya", "new-id"],
      line: { speaker: "new-id" },
      outfits: { "new-id": "grey suit, white shirt" },
    });
  });

  it("stores and carries over outfits given under a name", () => {
    const shots = validShots();
    shots[9]!.outfits[0]!.character = "MAYA";
    const outfits = check(shots).shots.slice(9).map((s) => s.draft.outfits.maya);
    expect(outfits).toEqual(Array(2).fill("red silk slip dress, Claire's grey jacket"));
  });

  it("rejects speeches given to the wrong character", () => {
    const shots = validShots();
    for (const { line } of shots) {
      if (line) line.speaker = line.speaker === "maya" ? "claire" : "maya";
    }
    const issues = check(shots).shots.flatMap((s) => s.textIssues.map((i) => i.code));
    expect(issues).toEqual(Array(6).fill("wrong_speaker"));
  });

  it("reads a blank line as nobody speaking", () => {
    const shots = validShots();
    shots[0]!.line = { speaker: "maya", text: "   " };
    shots[1]!.line = { speaker: "claire", text: "" };
    const answer = check(shots);
    expect(answer.problems).toBe(0);
    expect(answer.shots.slice(0, 2).map((s) => s.draft.line)).toEqual([null, null]);
  });
});

describe("correction loop", () => {
  it("makes one request when the answer is correct", async () => {
    const llm = fakeLlm(toAnswer(validShots()));
    start(llm.client);
    const detail = await split();
    expect(detail.scene).toMatchObject({ breakdownStatus: "ready", breakdownIssues: [] });
    expect(detail.shots.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(codes(detail).flat()).toEqual([]);
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0]!.model).toBe("gemini-3.8-flash");
  });

  it("names the shot, the rule and the values in the correction request", async () => {
    const llm = fakeLlm(toAnswer(invalidShots()), toAnswer(validShots()));
    start(llm.client);
    expect(codes(await split()).flat()).toEqual([]);
    expect(llm.requests).toHaveLength(2);
    const correction = llm.requests[1]!.messages.at(-1)!.text;
    expect(correction).toContain("Shot 3: duration is 8 s, allowed 2-6 s.");
    expect(correction).toContain(
      'Shot 8: character "waiter" is not in the list, allowed names: Maya, Claire.',
    );
  });

  it("after two corrections keeps every shot in order and flags the bad ones", async () => {
    const bad = toAnswer(invalidShots());
    const llm = fakeLlm(bad, bad, bad);
    start(llm.client);
    const detail = await split();
    expect(llm.requests).toHaveLength(3);
    expect(detail.scene.breakdownStatus).toBe("ready");
    expect(codes(detail)).toEqual([
      [],
      [],
      ["duration_out_of_range"],
      [],
      [],
      [],
      [],
      ["unknown_character"],
      [],
      [],
      [],
    ]);
  });

  it("keeps the best answer when a later one is unusable", async () => {
    const llm = fakeLlm(toAnswer(invalidShots()), "not json", '{"shots":[]}');
    start(llm.client);
    const detail = await split();
    expect(detail.shots).toHaveLength(11);
  });

  it("keeps the first answer when later ones are worse", async () => {
    const worse = invalidShots();
    worse[0]!.duration = 9;
    const llm = fakeLlm(toAnswer(invalidShots()), toAnswer(worse), toAnswer(worse));
    start(llm.client);
    expect((await split()).shots[0]!.duration).toBe(4);
    expect(llm.requests).toHaveLength(3);
  });

  it("does not trade all lines for fewer issues", async () => {
    const silent = validShots().map((shot) => ({ ...shot, line: null }));
    const wrongDurations = validShots();
    wrongDurations[2]!.duration = 8;
    wrongDurations[3]!.duration = 8;
    const llm = fakeLlm(toAnswer(wrongDurations), toAnswer(silent), toAnswer(silent));
    start(llm.client);
    const detail = await split();
    expect(detail.shots.filter((s) => s.line)).toHaveLength(6);
    expect(detail.scene.breakdownIssues).toEqual([]);
  });

  it("prefers flagged shots to a lost line", async () => {
    const waiters = validShots();
    for (const shot of waiters.slice(0, 5)) shot.characters.push("waiter");
    const lossy = validShots().filter((shot) => shot.line?.text !== "Then tell me. Now.");
    start(fakeLlm(toAnswer(waiters), toAnswer(lossy), toAnswer(lossy)).client);
    const detail = await split();
    expect(detail.shots.map((s) => s.line?.text)).toContain("Then tell me. Now.");
    expect(detail.scene.breakdownIssues).toEqual([]);
  });

  it("stores dialogue issues with the shot and lost words with the scene", async () => {
    const shots = validShots();
    shots[6]!.line!.text = "Then show me. Now.";
    shots[9]!.line = null;
    const bad = toAnswer(shots);
    start(fakeLlm(bad, bad, bad).client);
    const detail = await split();
    expect(codes(detail)[6]).toEqual(["text_changed"]);
    expect(detail.scene.breakdownIssues).toMatchObject([
      { code: "text_missing", actual: "I'm not leaving you alone with this." },
    ]);
  });

  describe("when names in the scene are not recognised", () => {
    const scene = ROOFTOP_SCENE.replace(/^(CLAIRE|MAYA): /gm, "$1 — ");

    it("warns the user without a correction request", async () => {
      const llm = fakeLlm(toAnswer(validShots()));
      start(llm.client);
      const detail = await split(scene);
      expect(detail.scene).toMatchObject({
        breakdownStatus: "ready",
        breakdownError: null,
        breakdownIssues: [{ code: "text_not_checked" }],
      });
      expect(codes(detail).flat()).toEqual([]);
      expect(llm.requests).toHaveLength(1);
    });

    it("does not mention the warning when it corrects something else", async () => {
      const llm = fakeLlm(toAnswer(invalidShots()), toAnswer(validShots()));
      start(llm.client);
      const detail = await split(scene);
      expect(llm.requests[1]!.messages.at(-1)!.text).not.toContain("- Scene:");
      expect(detail.scene.breakdownIssues).toHaveLength(1);
    });

    it("does not warn when no shot has a line", async () => {
      start(fakeLlm(toAnswer(validShots().map((shot) => ({ ...shot, line: null })))).client);
      expect((await split(scene)).scene.breakdownIssues).toEqual([]);
    });
  });

  it("accepts bold names among plain ones", async () => {
    start(fakeLlm(toAnswer(validShots())).client);
    const detail = await split(ROOFTOP_SCENE.replace("CLAIRE: I'm", "**CLAIRE**\nI'm"));
    expect(codes(detail).flat()).toEqual([]);
    expect(detail.scene.breakdownIssues).toEqual([]);
  });

  it("takes characters from the database: prompt, names, limits and outfits", async () => {
    const id = "6f1c2a9e-0000-4000-8000-000000000001";
    db.prepare("INSERT INTO characters (id, name, look, outfit) VALUES (?, ?, ?, ?)").run(
      id,
      "Мар'яна Коваль",
      "40, red hair",
      "green coat",
    );
    const shot = { ...validShots()[6]!, characters: ["Мар'яна Коваль"], outfits: [] };
    const say = (speaker: string, text: string) => ({ ...shot, line: { speaker, text } });
    const llm = fakeLlm(
      toAnswer([say("maya", "Раз, два."), say("Мар'яна Коваль", "Три.")]),
      toAnswer([say("Мар'яна Коваль", "Раз, два."), say("МАР’ЯНА КОВАЛЬ", "Три.")]),
    );
    start(llm.client);
    const detail = await split("МАР’ЯНА КОВАЛЬ\nРаз, два.\n\nМАР’ЯНА КОВАЛЬ: Три.");

    expect(llm.requests).toHaveLength(2);
    expect(llm.requests[0]!.system).toContain(
      `"Мар'яна Коваль". Look: 40, red hair. Starting outfit: green coat.`,
    );
    expect(llm.requests[1]!.messages.at(-1)!.text).toContain('is spoken by "Мар\'яна Коваль"');
    for (const { system, messages } of llm.requests) {
      expect(JSON.stringify([system, messages])).not.toContain(id);
    }
    expect(codes(detail).flat()).toEqual([]);
    expect(detail.scene.breakdownIssues).toEqual([]);
    expect(detail.shots.map((s) => s.line?.speaker)).toEqual([id, id]);
    expect(detail.shots[0]!.outfits).toEqual({ [id]: "green coat" });
  });

  it("opens a scene whose answer had a blank line", async () => {
    const shots = validShots();
    shots[0]!.line = { speaker: "maya", text: " " };
    start(fakeLlm(toAnswer(shots)).client);
    const detail = await split();
    expect(detail.scene.breakdownStatus).toBe("ready");
    expect(detail.shots[0]!.line).toBeNull();
  });

  it("creates no board when no answer is usable, and keeps the scene text", async () => {
    const llm = fakeLlm("not json", "", '{"shots":[{"duration":"long"}]}', toAnswer(validShots()));
    start(llm.client);
    const detail = await split();
    expect(llm.requests).toHaveLength(3);
    expect(detail.scene.breakdownStatus).toBe("failed");
    expect(detail.scene.breakdownError).toBeTruthy();
    expect(detail.scene.breakdownErrorCode).toBe("unusable_answer");
    expect(detail.scene.sourceText).toBe(ROOFTOP_SCENE.trim());
    expect(detail.shots).toEqual([]);

    const { id } = detail.scene;
    const retry = await app!.inject({ method: "POST", url: `/api/scenes/${id}/breakdown` });
    expect(retry.statusCode).toBe(202);
    const retried = await settled(id);
    expect(retried.scene).toMatchObject({ breakdownStatus: "ready",
      breakdownError: null,
      breakdownErrorCode: null,
    });
    expect(retried.shots).toHaveLength(11);
  });

  it("keeps the shots it already has when a correction request fails", async () => {
    const llm = fakeLlm(toAnswer(invalidShots()), new LlmError("overloaded", "overloaded"));
    start(llm.client);
    const detail = await split();
    expect(llm.requests).toHaveLength(2);
    expect(detail.scene.breakdownStatus).toBe("ready");
    expect(detail.scene.breakdownError).toContain("Не вдалося завершити виправлення");
    expect(detail.scene.breakdownErrorCode).toBe("overloaded");
    expect(detail.shots).toHaveLength(11);
    expect(codes(detail)[2]).toEqual(["duration_out_of_range"]);
  });

  it("does not spend corrections on a failed request", async () => {
    const llm = fakeLlm(new LlmError("rate_limited", "limit reached"));
    start(llm.client);
    const detail = await split();
    expect(llm.requests).toHaveLength(1);
    expect(detail.scene).toMatchObject({
      breakdownStatus: "failed",
      breakdownError: "limit reached",
      breakdownErrorCode: "rate_limited",
    });
  });

  it("takes limits, model and number of corrections from the settings", async () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      maxShotDurationSec: 8,
      llmCorrectionAttempts: 0,
      llmModelId: "other",
    };
    insertModel(db, {
      id: "other",
      title: "Other",
      name: "other-model",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const llm = fakeLlm(toAnswer(invalidShots()));
    start(llm.client);
    await app!.inject({ method: "PUT", url: "/api/settings", payload: settings });
    const detail = await split();
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0]!.model).toBe("other-model");
    expect(llm.requests[0]!.system).toContain("from 2 to 8 seconds");
    expect(codes(detail)[2]).toEqual([]);

    await app!.inject({ method: "PUT", url: "/api/settings", payload: DEFAULT_SETTINGS });
    const again = (await app!.inject(`/api/scenes/${detail.scene.id}`)).json() as SceneDetail;
    expect(codes(again)[2]).toEqual(["duration_out_of_range"]);
    expect(again.shots[2]!.duration).toBe(8);
  });

  it("puts the limits into the prompt", () => {
    const prompt = buildSystemPrompt({ characters: SEED_CHARACTERS, settings: DEFAULT_SETTINGS });
    expect(prompt).toContain("from 2 to 6 seconds");
    expect(prompt).toContain("fits 15 words");
  });
});

describe("scene lifecycle", () => {
  function hangingLlm() {
    let answer!: (text: string) => void;
    const client: LlmClient = {
      generate: ({ signal }) =>
        new Promise((resolve, reject) => {
          answer = resolve;
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    };
    return { client, answer: (text: string) => answer(text) };
  }
  const create = async () => {
    const res = await app!.inject({
      method: "POST",
      url: "/api/scenes",
      payload: { sourceText: ROOFTOP_SCENE },
    });
    return (res.json() as SceneDetail).scene;
  };

  it("does not start a second breakdown while one is running", async () => {
    const llm = hangingLlm();
    start(llm.client);
    const { id, breakdownStatus } = await create();
    expect(breakdownStatus).toBe("processing");
    const second = await app!.inject({ method: "POST", url: `/api/scenes/${id}/breakdown` });
    expect(second.statusCode).toBe(409);
    llm.answer(toAnswer(validShots()));
    expect((await settled(id)).shots).toHaveLength(11);
  });

  it("does not split a ready scene again", async () => {
    const llm = fakeLlm(toAnswer(validShots()));
    start(llm.client);
    const before = await split();
    const url = `/api/scenes/${before.scene.id}`;
    const again = await app!.inject({ method: "POST", url: `${url}/breakdown` });
    expect(again.statusCode).toBe(409);
    expect((await app!.inject(url)).json()).toEqual(before);
    expect(llm.requests).toHaveLength(1);
  });

  describe("announcing changes", () => {
    const status = (id: string) =>
      (
        db.prepare("SELECT breakdown_status AS s FROM scenes WHERE id = ?").get(id) as { s: string }
      ).s;
    const run = async (reply: string | Error, onChange: (id: string) => void) => {
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const service = new BreakdownService(db, fakeLlm(reply).client, log, onChange);
      const id = createScene(db, ROOFTOP_SCENE);
      service.start(id);
      await new Promise((resolve) => setImmediate(resolve));
      return { id, log };
    };

    it.each([
      ["success", toAnswer(validShots()), "ready"],
      ["failure", new LlmError("network", "no network"), "failed"],
    ])("happens on start and after the result is saved: %s", async (_what, reply, outcome) => {
      const seen: string[] = [];
      await run(reply, (id) => seen.push(status(id)));
      expect(seen).toEqual(["processing", outcome]);
    });

    it("does not affect the breakdown when it fails", async () => {
      const { id, log } = await run(toAnswer(validShots()), () => {
        throw new Error("bus is broken");
      });
      expect(status(id)).toBe("ready");
      expect(log.error).toHaveBeenCalledTimes(2);
    });

    it("is silent when the server stops", async () => {
      const onChange = vi.fn();
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const service = new BreakdownService(db, hangingLlm().client, log, onChange);
      service.start(createScene(db, ROOFTOP_SCENE));
      await service.stop();
      expect(onChange).toHaveBeenCalledTimes(1);
    });
  });

  describe("cancelling", () => {
    /** Ignores cancelling, so a late answer still arrives. */
    const setUp = () => {
      const pending: { signal: AbortSignal; answer: (text: string) => void }[] = [];
      const client: LlmClient = {
        generate: ({ signal }) =>
          new Promise((resolve) => pending.push({ signal, answer: resolve })),
      };
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const onChange = vi.fn();
      const service = new BreakdownService(db, client, log, onChange, 5);
      const startScene = () => {
        const id = createScene(db, ROOFTOP_SCENE);
        service.start(id);
        return id;
      };
      return { service, pending, log, onChange, startScene };
    };
    const status = (id: string) =>
      db.prepare("SELECT breakdown_status AS s FROM scenes WHERE id = ?").get(id);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    it("stops the request, and a late answer changes nothing", async () => {
      const { service, pending, log, onChange, startScene } = setUp();
      const id = startScene();
      onChange.mockClear();

      service.cancel(id);
      expect(pending[0]!.signal.aborted).toBe(true);
      pending[0]!.answer(toAnswer(validShots()));
      await settle();

      expect(status(id)).toEqual({ s: "processing" });
      expect(pending).toHaveLength(1);
      for (const call of [onChange, log.info, log.warn, log.error]) {
        expect(call).not.toHaveBeenCalled();
      }
    });

    it("leaves other scenes alone", async () => {
      const { service, pending, startScene } = setUp();
      const [first, second] = [startScene(), startScene()];

      service.cancel(first);
      expect(pending[1]!.signal.aborted).toBe(false);
      for (const { answer } of pending) answer(toAnswer(validShots()));
      await settle();

      expect([status(first), status(second)]).toEqual([{ s: "processing" }, { s: "ready" }]);
    });

    it("ends the attempts to save a result", async () => {
      const { service, pending, log, onChange, startScene } = setUp();
      db.function("fail_write", () => {
        throw new Database.SqliteError("disk is full", "SQLITE_FULL");
      });
      db.exec(`
        CREATE TRIGGER broken BEFORE UPDATE ON scenes WHEN NEW.breakdown_status = 'ready'
        BEGIN SELECT fail_write(); END
      `);
      const id = startScene();
      onChange.mockClear();
      pending[0]!.answer(toAnswer(validShots()));
      await vi.waitFor(() => expect(log.error).toHaveBeenCalled());

      service.cancel(id);
      log.error.mockClear();
      db.exec("DROP TRIGGER broken");
      await settle();

      expect(status(id)).toEqual({ s: "processing" });
      expect(log.error).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
    });

    it("does nothing when no breakdown runs", async () => {
      const { service, pending, startScene } = setUp();
      const id = startScene();
      pending[0]!.answer(toAnswer(validShots()));
      await settle();

      service.cancel(id);
      service.cancel("nope");
      expect(status(id)).toEqual({ s: "ready" });
    });
  });

  describe("when the result cannot be saved", () => {
    const RETRY_DELAY_MS = 5;
    const setUp = (target: Db, reply: string | Error, retryDelayMs = RETRY_DELAY_MS) => {
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const seen: string[] = [];
      const status = () =>
        (target.prepare("SELECT breakdown_status AS s FROM scenes").get() as { s: string }).s;
      const service = new BreakdownService(
        target,
        fakeLlm(reply).client,
        log,
        () => seen.push(status()),
        retryDelayMs,
      );
      const run = () => service.start(createScene(target, ROOFTOP_SCENE));
      return { service, log, seen, status, run };
    };
    const breakWrites = (code: "SQLITE_FULL" | "SQLITE_CORRUPT", ...statuses: string[]) => {
      db.function("fail_write", () => {
        throw new Database.SqliteError("broken write", code);
      });
      db.exec(`
        CREATE TRIGGER broken BEFORE UPDATE ON scenes
        WHEN NEW.breakdown_status IN (${statuses.map((s) => `'${s}'`).join(", ")})
        BEGIN SELECT fail_write(); END
      `);
    };

    it.each([
      ["a failure", new LlmError("network", "no network"), "failed"],
      ["an answer", toAnswer(validShots()), "ready"],
    ])("repeats saving %s until it works, then announces it", async (_what, reply, outcome) => {
      breakWrites("SQLITE_FULL", outcome);
      const { log, seen, status, run } = setUp(db, reply);
      run();
      await vi.waitFor(() => expect(log.error.mock.calls.length).toBeGreaterThan(1));
      expect(seen).toEqual(["processing"]);

      db.exec("DROP TRIGGER broken");
      await vi.waitFor(() => expect(seen).toEqual(["processing", outcome]));
      expect(status()).toBe(outcome);
    });

    it("fails the scene when the answer itself cannot be stored", async () => {
      breakWrites("SQLITE_CORRUPT", "ready");
      const { seen, run } = setUp(db, toAnswer(validShots()));
      run();
      await vi.waitFor(() => expect(seen).toEqual(["processing", "failed"]));
    });

    it("logs once and announces nothing when even the failure cannot be stored", async () => {
      breakWrites("SQLITE_CORRUPT", "ready", "failed");
      const { service, log, seen, run } = setUp(db, new LlmError("network", "no network"));
      run();
      await vi.waitFor(() => expect(log.error).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * 4));

      expect(log.error.mock.calls).toEqual([
        [expect.anything(), "A failed breakdown could not be saved"],
      ]);
      expect(seen).toEqual(["processing"]);
      await service.stop();
    });

    it("keeps the answer while another program holds the database", async () => {
      const folder = mkdtempSync(path.join(tmpdir(), "storyboard-"));
      const file = path.join(folder, "test.db");
      const target = openDb(file);
      const other = openDb(file);
      try {
        const { log, seen, run } = setUp(target, toAnswer(validShots()));
        run();
        other.exec("BEGIN IMMEDIATE");
        await vi.waitFor(() => expect(log.error).toHaveBeenCalled(), 5_000);
        other.exec("ROLLBACK");

        await vi.waitFor(() => expect(seen).toEqual(["processing", "ready"]), 5_000);
        expect(target.prepare("SELECT count(*) AS n FROM shots").get()).toEqual({ n: 11 });
      } finally {
        other.close();
        target.close();
        rmSync(folder, { recursive: true });
      }
    });

    it("does not hold a stopping server", async () => {
      breakWrites("SQLITE_FULL", "failed");
      const { service, log, status, run } = setUp(db, new LlmError("network", "x"), 60_000);
      run();
      await vi.waitFor(() => expect(log.error).toHaveBeenCalled());

      const stoppedAt = Date.now();
      await service.stop();
      expect(Date.now() - stoppedAt).toBeLessThan(1_000);
      expect(log.error).toHaveBeenCalledTimes(1);
      expect(status()).toBe("processing");
    });
  });

  describe("logging", () => {
    const run = async (client: LlmClient, meanwhile: (id: string) => void = () => {}) => {
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const service = new BreakdownService(db, client, log);
      const id = createScene(db, ROOFTOP_SCENE);
      service.start(id);
      meanwhile(id);
      await new Promise((resolve) => setImmediate(resolve));
      return log;
    };

    it("records why no answer was usable", async () => {
      const log = await run(fakeLlm("not json", "not json", "not json").client);
      expect(log.warn).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "The answer is not valid JSON." }),
        "No usable LLM answer",
      );
    });

    it("records every request without the scene text", async () => {
      const replies = [toAnswer(invalidShots()), "not json", new LlmError("overloaded", "x")];
      const { client } = fakeLlm(...replies);
      const log = await run({
        generate: (request) => {
          request.onDetails?.({ finishReason: "STOP", inputTokens: 900, outputTokens: 700 });
          return client.generate(request);
        },
      });

      const answered = { finishReason: "STOP", inputTokens: 900, outputTokens: 700 };
      const common = { model: "gemini-3.8-flash", durationMs: expect.any(Number), ...answered };
      const sceneId = expect.any(String);
      const issues = { duration_out_of_range: 1, unknown_character: 1 };
      expect(log.info.mock.calls).toEqual([
        [
          { sceneId, ...common, attempt: 1, outcome: "answered", problems: 2, issues },
          "LLM request",
        ],
        [{ sceneId, ...common, attempt: 2, outcome: "unusable" }, "LLM request"],
        [{ sceneId, ...common, attempt: 3, outcome: "overloaded" }, "LLM request"],
      ]);
      expect(JSON.stringify(log.info.mock.calls)).not.toContain("supposed");
    });

    it("records the switch to the reserve model", async () => {
      insertModel(db, {
        id: "reserve",
        title: "Reserve",
        name: "gemini-reserve",
        createdAt: "2026-01-01T00:00:00.000Z",
      });
      saveSettings(db, { ...DEFAULT_SETTINGS, reserveLlmModelId: "reserve" });

      const log = await run(fakeLlm(new LlmError("timeout", "x"), toAnswer(validShots())).client);

      expect(log.warn.mock.calls).toEqual([
        [
          {
            sceneId: expect.any(String),
            fromModel: "gemini-3.8-flash",
            toModel: "gemini-reserve",
            reason: "timeout",
          },
          "Reserve model takes over",
        ],
      ]);
    });

    it("records a failed request with its cause", async () => {
      const err = new LlmError("network", "no network", { cause: new TypeError("fetch failed") });
      const log = await run(fakeLlm(err).client);
      expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ err }), expect.any(String));
    });

    it("hides an unexpected failure behind the internal code", async () => {
      const log = await run(fakeLlm(new Error("bug")).client);
      expect(log.error).toHaveBeenCalled();
      expect(db.prepare("SELECT breakdown_error_code AS code FROM scenes").get()).toEqual({
        code: "internal",
      });
    });

    it("stays silent when the scene was deleted meanwhile", async () => {
      const llm = hangingLlm();
      const log = await run(llm.client, (id) => {
        db.prepare("DELETE FROM scenes WHERE id = ?").run(id);
        llm.answer(toAnswer(validShots()));
      });
      expect(log.warn).not.toHaveBeenCalled();
      expect(log.error).not.toHaveBeenCalled();
    });
  });

  it("limits the whole breakdown to 5 minutes and keeps the shots it has", async () => {
    vi.useFakeTimers();
    try {
      const hanging = hangingLlm();
      let requests = 0;
      const client: LlmClient = {
        generate: (request) =>
          requests++ === 0
            ? Promise.resolve(toAnswer(invalidShots()))
            : hanging.client.generate(request).catch(() => {
                throw new LlmError("timeout", "timeout");
              }),
      };
      const service = new BreakdownService(db, client, { info: vi.fn(), warn: vi.fn(), error: vi.fn() });
      const id = createScene(db, ROOFTOP_SCENE);
      const status = () =>
        db.prepare("SELECT breakdown_status AS s FROM scenes WHERE id = ?").get(id);
      service.start(id);
      await vi.advanceTimersByTimeAsync(299_000);
      expect(status()).toEqual({ s: "processing" });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(status()).toEqual({ s: "ready" });
      expect(db.prepare("SELECT count(*) AS n FROM shots").get()).toEqual({ n: 11 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stores when the latest breakdown started, and a refused one does not change it", async () => {
    const startedAt = (detail: SceneDetail) => Date.parse(detail.scene.breakdownStartedAt!);
    const llm = fakeLlm(new LlmError("network", "no network"), toAnswer(validShots()));
    start(llm.client);

    const before = Date.now();
    const failed = await split();
    expect(startedAt(failed)).toBeGreaterThanOrEqual(before);
    expect(startedAt(failed)).toBeLessThanOrEqual(Date.now());

    await new Promise((resolve) => setTimeout(resolve, 5));
    const url = `/api/scenes/${failed.scene.id}/breakdown`;
    await app!.inject({ method: "POST", url });
    const ready = await settled(failed.scene.id);
    expect(startedAt(ready)).toBeGreaterThan(startedAt(failed));

    expect((await app!.inject({ method: "POST", url })).statusCode).toBe(409);
    expect((await settled(failed.scene.id)).scene).toEqual(ready.scene);
  });

  it("marks an interrupted breakdown as failed after a restart", async () => {
    start(hangingLlm().client);
    const { id } = await create();
    await app!.close();

    start(fakeLlm().client);
    const detail = (await app!.inject(`/api/scenes/${id}`)).json() as SceneDetail;
    expect(detail.scene.breakdownStatus).toBe("failed");
    expect(detail.scene.breakdownErrorCode).toBe("interrupted");
    expect(detail.scene.sourceText).toBe(ROOFTOP_SCENE.trim());
  });

  it("discards an answer for a scene deleted meanwhile", async () => {
    const llm = hangingLlm();
    start(llm.client);
    const { id } = await create();
    db.prepare("DELETE FROM scenes WHERE id = ?").run(id);
    llm.answer(toAnswer(validShots()));
    await new Promise((resolve) => setImmediate(resolve));
    expect(db.prepare("SELECT count(*) AS n FROM shots").get()).toEqual({ n: 0 });
  });

  it("rejects an empty scene and an unknown id", async () => {
    start(fakeLlm().client);
    const empty = await app!.inject({
      method: "POST",
      url: "/api/scenes",
      payload: { sourceText: " " },
    });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.fields).toHaveProperty("sourceText");
    expect((await app!.inject("/api/scenes/nope")).statusCode).toBe(404);
    const retry = await app!.inject({ method: "POST", url: "/api/scenes/nope/breakdown" });
    expect(retry.statusCode).toBe(404);
  });
});

describe("Gemini errors", () => {
  it("explains a missing key and keeps the scene", async () => {
    start(createGeminiClient(null));
    const { scene } = await split();
    expect(scene.breakdownStatus).toBe("failed");
    expect(scene.breakdownError).toContain("GEMINI_API_KEY");
    expect(scene.breakdownErrorCode).toBe("missing_key");
  });

  it.each([
    [401, "Unauthenticated", "invalid_key", "GEMINI_API_KEY"],
    [400, "API key not valid. Please pass a valid API key.", "invalid_key", "GEMINI_API_KEY"],
    [404, "not found", "model_not_found", "«some-model»"],
    [429, "quota", "rate_limited", "ліміт"],
    [503, "overloaded", "overloaded", "перевантажений"],
    [400, "bad schema", "request_rejected", "код 400"],
  ])("status %s, %s", (status, message, code, expected) => {
    const error = toLlmError(new ApiError({ status, message }), "some-model");
    expect(error.code).toBe(code);
    expect(error.message).toContain(expected);
  });

  describe("429", () => {
    const explain = (message: string) =>
      toLlmError(new ApiError({ status: 429, message }), "some-model");

    it("advises another model or tomorrow when the daily limit is used up", () => {
      const error = explain(quotaErrorBody([DAILY_REQUESTS, MINUTE_REQUESTS, MINUTE_TOKENS]));

      expect(error.code).toBe("rate_limited");
      expect(error.message).toBe(
        "Денний ліміт запитів до моделі «some-model» вичерпано. Виберіть іншу модель у налаштуваннях або спробуйте завтра.",
      );
    });

    it("advises to wait when only a limit per minute is reached", () => {
      const error = explain(quotaErrorBody([MINUTE_REQUESTS, MINUTE_TOKENS]));

      expect(error.code).toBe("rate_limited");
      expect(error.message).toContain("Зачекайте трохи");
    });

    it.each(["quota", "{}", '{"error":{"message":"PerDay"}}', '{"error":{"details":[{}]}}'])(
      "advises to wait when the limit is not named: %s",
      (body) => {
        expect(explain(body).message).toContain("Зачекайте трохи");
      },
    );

    it.each([
      ["a limit without an id", { quotaMetric: "requests" }],
      ["a limit with an odd id", { quotaId: "two words" }],
      ["no limit at all", null],
    ])("still sees the daily limit beside %s", (_, unreadable) => {
      const body = JSON.parse(quotaErrorBody([DAILY_REQUESTS]));
      body.error.details[0].violations.unshift(unreadable);
      body.error.details.unshift({ violations: "none" }, null);

      const error = explain(JSON.stringify(body));
      expect(error.message).toContain("Денний ліміт");
      expect(error.cause).toEqual(
        new Error(`Gemini answered with status 429 (${DAILY_REQUESTS})`),
      );
    });

    it("names the reached limits in the cause for the log, and nothing else from the body", () => {
      expect(explain(quotaErrorBody([DAILY_REQUESTS, MINUTE_REQUESTS])).cause).toEqual(
        new Error(`Gemini answered with status 429 (${DAILY_REQUESTS}, ${MINUTE_REQUESTS})`),
      );
      expect(explain(quotaErrorBody(["PerDay for key AIza secret"])).cause).toEqual(
        new Error("Gemini answered with status 429"),
      );
    });
  });

  it("explains a network failure", () => {
    const error = toLlmError(new TypeError("fetch failed"), "m");
    expect(error.code).toBe("network");
    expect(error.message).toContain("інтернет");
  });
});
