import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_SETTINGS, type Model, modelSchema } from "@storyboard/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import type { CheckModel } from "../src/breakdown/checkModel.ts";
import { LlmError } from "../src/breakdown/llm.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { getBreakdownModels } from "../src/repositories/models.ts";
import { noImages } from "./fixtures/generation.ts";

const PRO = { title: "Розумніша", name: "gemini-pro" };
const DEFAULT_ID = DEFAULT_SETTINGS.llmModelId;

let db: Db;
let app: ReturnType<typeof buildApp>;
let checkModel: ReturnType<typeof vi.fn<CheckModel>>;

beforeEach(() => {
  db = openDb(":memory:");
  checkModel = vi.fn<CheckModel>(async () => {});
  app = buildApp({
    db,
    llm: { generate: () => Promise.reject(new Error("Unexpected LLM request")) },
    llmConfigured: true,
    checkModel,
    images: noImages,
    logLevel: "silent",
  });
});

afterEach(async () => {
  await app.close();
  db.close();
});

const list = async () => (await app.inject("/api/models")).json() as Model[];
const add = (payload: object) => app.inject({ method: "POST", url: "/api/models", payload });
const edit = (id: string, payload: object) =>
  app.inject({ method: "PATCH", url: `/api/models/${id}`, payload });
const remove = (id: string) => app.inject({ method: "DELETE", url: `/api/models/${id}` });
const save = (change: object) =>
  app.inject({ method: "PUT", url: "/api/settings", payload: { ...DEFAULT_SETTINGS, ...change } });
const select = (llmModelId: unknown) => save({ llmModelId });

describe("the list of models", () => {
  it("has the default model, selected, in a fresh database", async () => {
    expect(await list()).toMatchObject([
      { id: DEFAULT_ID, title: "Gemini 3.8 Flash", name: "gemini-3.8-flash" },
    ]);
  });

  it("gets a checked model at the end and does not select it", async () => {
    const response = await add({ title: " Розумніша ", name: " models/gemini-pro " });

    expect(response.statusCode).toBe(201);
    const model = modelSchema.parse(response.json());
    expect(model).toMatchObject(PRO);
    expect((await list())[1]).toEqual(model);
    expect(checkModel).toHaveBeenCalledExactlyOnceWith("gemini-pro", expect.any(AbortSignal));
    expect((await app.inject("/api/settings")).json().llmModelId).toBe(DEFAULT_ID);
  });

  it("may have one title for different models", async () => {
    await add(PRO);
    expect((await add({ ...PRO, name: "gemini-other" })).statusCode).toBe(201);
  });
});

describe("a model that cannot be added", () => {
  it.each(["gemini-3.8-flash", "Gemini-3.8-FLASH", "models/gemini-3.8-flash"])(
    "is one that the list has, and Google is not asked: %s",
    async (name) => {
      const response = await add({ title: "Ще одна", name });

      expect(response.statusCode).toBe(409);
      expect(response.json().error).toEqual({
        code: "conflict",
        message: "Модель з такою назвою вже є",
        fields: { name: "Модель з такою назвою вже є" },
      });
      expect(checkModel).not.toHaveBeenCalled();
    },
  );

  it("is the second of two added at the same time", async () => {
    let finish = () => {};
    const answered = new Promise<void>((resolve) => (finish = resolve));
    checkModel.mockImplementation(() => answered);

    const adding = [add(PRO), add({ ...PRO, title: "Інша" })];
    await vi.waitFor(() => expect(checkModel).toHaveBeenCalledTimes(2));
    finish();

    const statuses = (await Promise.all(adding)).map((response) => response.statusCode);
    expect(statuses.sort()).toEqual([201, 409]);
    expect(await list()).toHaveLength(2);
  });

  it("is one that Google does not know: the error is about the name", async () => {
    checkModel.mockRejectedValue(new LlmError("model_not_found", "Модель не знайдено."));

    const response = await add(PRO);

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatchObject({
      code: "validation_error",
      fields: { name: "Модель не знайдено." },
    });
    expect(await list()).toHaveLength(1);
  });

  it.each(["missing_key", "invalid_key", "rate_limited", "overloaded", "network", "timeout"] as const)(
    "is one that could not be checked: %s, and no field is to blame",
    async (code) => {
      checkModel.mockRejectedValue(new LlmError(code, "Причина."));

      const response = await add(PRO);

      expect(response.statusCode).toBe(503);
      expect(response.json().error).toEqual({ code: "model_not_checked", message: "Причина." });
      expect(await list()).toHaveLength(1);
    },
  );

  it.each<[string, object, string[]]>([
    ["nothing", {}, ["title", "name"]],
    ["empty texts", { title: " ", name: " models/ " }, ["title", "name"]],
    ["long texts", { title: "x".repeat(101), name: "x".repeat(101) }, ["title", "name"]],
    ["a wrong type", { ...PRO, name: 5 }, ["name"]],
  ])("is described in Ukrainian by field: %s", async (_case, payload, names) => {
    const response = await add(payload);

    expect(response.statusCode).toBe(400);
    const { fields } = response.json().error;
    expect(Object.keys(fields)).toEqual(names);
    for (const name of names) expect(fields[name]).toMatch(/^[А-ЯІЇЄ]/);
    expect(checkModel).not.toHaveBeenCalled();
  });

  it("is not waited for when the page is closed", async () => {
    let signal: AbortSignal | undefined;
    checkModel.mockImplementation((_name, given) => {
      signal = given;
      return new Promise((_, reject) =>
        given.addEventListener("abort", () => reject(new LlmError("network", "Скасовано"))),
      );
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    const page = new AbortController();

    const request = fetch(`http://127.0.0.1:${port}/api/models`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(PRO),
      signal: page.signal,
    }).catch(() => {});
    await vi.waitFor(() => expect(signal).toBeDefined());
    page.abort();
    await request;

    await vi.waitFor(() => expect(signal!.aborted).toBe(true));
    expect(await list()).toHaveLength(1);
  });
});

describe("editing a model", () => {
  const MINI = { title: "Швидка", name: "gemini-mini" };
  let pro: Model;

  beforeEach(async () => {
    pro = (await add(PRO)).json();
    await add(MINI);
    checkModel.mockClear();
  });

  it.each<[string, object, object]>([
    ["title", { title: " Нова " }, { title: "Нова" }],
    ["name", { name: " models/gemini-new " }, { name: "gemini-new" }],
    ["title and name", { title: "Нова", name: "gemini-new" }, { title: "Нова", name: "gemini-new" }],
  ])("changes only the %s and keeps the place in the list", async (_case, payload, changed) => {
    const [first, , last] = await list();

    const response = await edit(pro.id, payload);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ...pro, ...changed });
    expect(await list()).toEqual([first, { ...pro, ...changed }, last]);
  });

  it("asks Google about a new name, but not about a title", async () => {
    await edit(pro.id, { title: "Нова" });
    expect(checkModel).not.toHaveBeenCalled();

    await edit(pro.id, { name: "gemini-new" });
    expect(checkModel).toHaveBeenCalledExactlyOnceWith("gemini-new", expect.any(AbortSignal));
  });

  it.each(["gemini-pro", " models/gemini-pro "])(
    "does not ask Google about its own name: %s",
    async (name) => {
      const response = await edit(pro.id, { title: "Нова", name });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ ...pro, title: "Нова" });
      expect(checkModel).not.toHaveBeenCalled();
    },
  );

  it("saves its own name in another case only when Google confirms it", async () => {
    checkModel.mockRejectedValueOnce(new LlmError("model_not_found", "Причина."));
    expect((await edit(pro.id, { name: "Gemini-Pro" })).statusCode).toBe(400);
    expect((await list())[1]).toEqual(pro);

    const response = await edit(pro.id, { name: "Gemini-Pro" });

    expect(response.statusCode).toBe(200);
    expect((await list())[1]).toEqual({ ...pro, name: "Gemini-Pro" });
    expect(checkModel).toHaveBeenCalledTimes(2);
  });

  it("writes nothing when nothing is new", async () => {
    db.exec(`CREATE TRIGGER no_writes BEFORE UPDATE ON models
             BEGIN SELECT RAISE(ABORT, 'written'); END`);

    const response = await edit(pro.id, { title: PRO.title, name: "models/gemini-pro" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(pro);
  });

  it("refuses the name of another model without asking Google", async () => {
    const before = await list();

    const response = await edit(pro.id, { title: "Нова", name: "models/Gemini-Mini" });

    expect(response.statusCode).toBe(409);
    expect(response.json().error).toMatchObject({
      code: "conflict",
      fields: { name: "Модель з такою назвою вже є" },
    });
    expect(checkModel).not.toHaveBeenCalled();
    expect(await list()).toEqual(before);
  });

  it.each([
    ["model_not_found", 400, { code: "validation_error", fields: { name: "Причина." } }],
    ["overloaded", 503, { code: "model_not_checked", message: "Причина." }],
  ] as const)("saves nothing, not even the title, after %s", async (code, status, error) => {
    const before = await list();
    checkModel.mockRejectedValue(new LlmError(code, "Причина."));

    const response = await edit(pro.id, { title: "Нова", name: "gemini-new" });

    expect(response.statusCode).toBe(status);
    expect(response.json().error).toMatchObject(error);
    expect("fields" in response.json().error).toBe(status === 400);
    expect(await list()).toEqual(before);
  });

  describe("while Google is answering", () => {
    let finish: () => void;

    beforeEach(() => {
      const answered = new Promise<void>((resolve) => (finish = resolve));
      checkModel.mockImplementation(() => answered);
    });

    /** The request is sent, but its check is not finished. */
    async function startEdit(id: string, payload: object) {
      const calls = checkModel.mock.calls.length;
      const response = edit(id, payload).then((answer) => answer);
      await vi.waitFor(() => expect(checkModel).toHaveBeenCalledTimes(calls + 1));
      return { response };
    }

    it("gives one name to only one of two models", async () => {
      const first = await startEdit(pro.id, { name: "gemini-new" });
      const second = await startEdit(DEFAULT_ID, { name: "Gemini-New" });
      finish();

      const statuses = [(await first.response).statusCode, (await second.response).statusCode];
      expect(statuses.sort()).toEqual([200, 409]);
      const names = (await list()).map((model) => model.name.toLowerCase());
      expect(names.filter((name) => name === "gemini-new")).toHaveLength(1);
    });

    it("keeps a title that was saved in the meantime", async () => {
      const { response } = await startEdit(pro.id, { name: "gemini-new" });
      await edit(pro.id, { title: "Нова" });
      finish();

      expect((await response).json()).toEqual({ ...pro, title: "Нова", name: "gemini-new" });
    });

    it("does not bring back a model that was deleted in the meantime", async () => {
      const { response } = await startEdit(pro.id, { name: "gemini-new" });
      await remove(pro.id);
      finish();

      expect((await response).statusCode).toBe(404);
      expect(await list()).toHaveLength(2);
    });
  });

  it("answers 404 for an unknown model without asking Google", async () => {
    const response = await edit("missing", { name: "gemini-new" });

    expect(response.statusCode).toBe(404);
    expect(response.json().error.message).toBe("Модель не знайдено");
    expect(checkModel).not.toHaveBeenCalled();
  });

  it.each<[string, object, string[]]>([
    ["nothing", {}, ["_"]],
    ["an unknown field", { title: "Нова", id: "x" }, ["_"]],
    ["empty texts", { title: " ", name: "models/" }, ["title", "name"]],
    ["a long name", { name: "x".repeat(101) }, ["name"]],
    ["a wrong type", { title: 5 }, ["title"]],
  ])("refuses a wrong body: %s", async (_case, payload, names) => {
    const response = await edit(pro.id, payload);

    expect(response.statusCode).toBe(400);
    expect(Object.keys(response.json().error.fields)).toEqual(names);
    expect(checkModel).not.toHaveBeenCalled();
  });
});

describe("the selected model", () => {
  it("can be edited: it stays selected and the breakdown gets the new name", async () => {
    const response = await edit(DEFAULT_ID, { title: "Нова", name: "gemini-new" });

    expect(response.statusCode).toBe(200);
    expect((await app.inject("/api/settings")).json()).toEqual(DEFAULT_SETTINGS);
    expect(getBreakdownModels(db).main.name).toBe("gemini-new");
  });

  it("is any saved one, and only it cannot be deleted", async () => {
    const { id } = (await add(PRO)).json();
    expect((await select(id)).statusCode).toBe(200);

    const refused = await remove(id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe("conflict");

    expect((await remove(DEFAULT_ID)).statusCode).toBe(204);
    expect(await list()).toMatchObject([PRO]);
    expect((await remove(DEFAULT_ID)).statusCode).toBe(404);
  });

  it("may have a reserve, which can be edited but not deleted while it is chosen", async () => {
    const { id } = (await add(PRO)).json();
    const saved = await save({ reserveLlmModelId: id });
    expect(saved.statusCode).toBe(200);
    expect((await app.inject("/api/settings")).json().reserveLlmModelId).toBe(id);

    const refused = await remove(id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.message).toContain("запасною");

    await edit(id, { name: "gemini-new" });
    expect(getBreakdownModels(db).reserve?.name).toBe("gemini-new");

    await save({ reserveLlmModelId: null });
    expect(getBreakdownModels(db).reserve).toBeNull();
    expect((await remove(id)).statusCode).toBe(204);
  });

  it("cannot be its own reserve, but the two can be swapped at once", async () => {
    const { id } = (await add(PRO)).json();
    await save({ reserveLlmModelId: id });

    const refused = await save({ llmModelId: id, reserveLlmModelId: id });
    expect(refused.statusCode).toBe(400);
    expect(Object.keys(refused.json().error.fields)).toEqual(["reserveLlmModelId"]);
    expect(getBreakdownModels(db).main.id).toBe(DEFAULT_ID);

    const swapped = await save({ llmModelId: id, reserveLlmModelId: DEFAULT_ID });
    expect(swapped.statusCode).toBe(200);
    expect(getBreakdownModels(db)).toMatchObject({ main: { id }, reserve: { id: DEFAULT_ID } });
  });

  it.each([
    [{ reserveLlmModelId: "gone" }, ["reserveLlmModelId"]],
    [{ llmModelId: "gone", reserveLlmModelId: "gone too" }, ["llmModelId", "reserveLlmModelId"]],
  ])("must be saved, and so must the reserve: %o", async (change, fields) => {
    const response = await save(change);

    expect(response.statusCode).toBe(400);
    expect(Object.keys(response.json().error.fields)).toEqual(fields);
    expect((await app.inject("/api/settings")).json()).toEqual(DEFAULT_SETTINGS);
  });

  it("cannot be one that is not in the list", async () => {
    const { id } = (await add(PRO)).json();
    await remove(id);

    const response = await select(id);

    expect(response.statusCode).toBe(400);
    expect(response.json().error.fields).toEqual({
      llmModelId: "Цієї моделі вже немає у списку. Виберіть іншу.",
    });
    expect((await app.inject("/api/settings")).json()).toEqual(DEFAULT_SETTINGS);
  });
});

it("does not get a deleted default model back after a restart", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "storyboard-models-"));
  const file = path.join(dir, "test.db");

  const before = openDb(file);
  before.exec(`
    INSERT INTO models (id, title, name, created_at) VALUES ('pro', 'Pro', 'gemini-pro', '2026-01-01T00:00:00Z');
    UPDATE settings SET value = json_set(value, '$.llmModelId', 'pro');
    DELETE FROM models WHERE id = '${DEFAULT_ID}';
  `);
  before.close();

  const after = openDb(file);
  expect(after.prepare("SELECT id FROM models").pluck().all()).toEqual(["pro"]);
  after.close();
  rmSync(dir, { recursive: true });
});
