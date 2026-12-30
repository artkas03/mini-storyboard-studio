import { DEFAULT_SETTINGS } from "@storyboard/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { LlmError } from "../src/breakdown/llm.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { deleteModel, insertModel } from "../src/repositories/models.ts";
import { getScene } from "../src/repositories/scenes.ts";
import { saveSettings } from "../src/repositories/settings.ts";
import { noImages } from "./fixtures/generation.ts";
import { ROOFTOP_SCENE, toAnswer, validShots } from "./fixtures/rooftop.ts";

const MAIN = "gemini-3.8-flash";
const RESERVE = "gemini-reserve";

let db: Db;
let app: ReturnType<typeof buildApp>;
let overloaded: string[];
let asked: string[];
let beforeAnswer: () => void;

beforeEach(() => {
  db = openDb(":memory:");
  insertModel(db, {
    id: "reserve",
    title: "Запасна",
    name: RESERVE,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  overloaded = [];
  asked = [];
  beforeAnswer = () => {};
  app = buildApp({
    db,
    llm: {
      async generate({ model }) {
        asked.push(model);
        beforeAnswer();
        if (overloaded.includes(model)) throw new LlmError("overloaded", "Перевантажено");
        return toAnswer(validShots());
      },
    },
    llmConfigured: true,
    images: noImages,
    logLevel: "silent",
  });
});

afterEach(async () => {
  await app.close();
  db.close();
});

const chooseReserve = () =>
  saveSettings(db, { ...DEFAULT_SETTINGS, reserveLlmModelId: "reserve" });

async function split() {
  const response = await app.inject({
    method: "POST",
    url: "/api/scenes",
    payload: { sourceText: ROOFTOP_SCENE },
  });
  const { id } = response.json().scene;
  await vi.waitFor(() => expect(getScene(db, id)!.breakdownStatus).not.toBe("processing"));

  return (await app.inject(`/api/scenes/${id}`)).json().scene;
}

it("stores the main model when it answers", async () => {
  chooseReserve();

  expect(await split()).toMatchObject({
    breakdownStatus: "ready",
    breakdownModel: { name: MAIN, isReserve: false },
  });
  expect(asked).toEqual([MAIN]);
});

it("switches to the reserve model from the settings and stores it", async () => {
  chooseReserve();
  overloaded = [MAIN];

  expect(await split()).toMatchObject({
    breakdownStatus: "ready",
    breakdownModel: { name: RESERVE, isReserve: true },
  });
  expect(asked).toEqual([MAIN, RESERVE]);
});

it("keeps the model as it was at the start, even if it is deleted before the answer", async () => {
  chooseReserve();
  overloaded = [MAIN];
  beforeAnswer = () => {
    saveSettings(db, DEFAULT_SETTINGS);
    deleteModel(db, "reserve");
  };

  const { breakdownModel } = await split();

  expect(breakdownModel).toEqual({ name: RESERVE, isReserve: true });
});

it("fails without a reserve model and stores none", async () => {
  overloaded = [MAIN];

  expect(await split()).toMatchObject({
    breakdownStatus: "failed",
    breakdownErrorCode: "overloaded",
    breakdownModel: null,
  });
  expect(asked).toEqual([MAIN]);
});
