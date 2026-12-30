import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, formatNumber, settingsSchema } from "../src/index.ts";

const ENGLISH_ZOD_TEXT = /invalid|expected|too (small|big)|unrecognized/i;

const errorMessages = (input: unknown) =>
  settingsSchema.safeParse(input).error?.issues.map((issue) => issue.message) ?? [];

describe("settingsSchema", () => {
  it("accepts the defaults from the assignment", () => {
    expect(settingsSchema.parse(DEFAULT_SETTINGS)).toEqual({
      minShotDurationSec: 2,
      maxShotDurationSec: 6,
      wordsPerSecond: 2.5,
      llmCorrectionAttempts: 2,
      llmModelId: "default",
      reserveLlmModelId: null,
    });
  });

  it("has no reserve model when settings were saved before it existed", () => {
    const { reserveLlmModelId: _absent, ...old } = DEFAULT_SETTINGS;
    expect(settingsSchema.parse(old)).toEqual(DEFAULT_SETTINGS);
  });

  it("rejects a reserve model equal to the main one", () => {
    const same = { ...DEFAULT_SETTINGS, reserveLlmModelId: DEFAULT_SETTINGS.llmModelId };
    const result = settingsSchema.safeParse(same);
    expect(result.error?.issues).toMatchObject([
      { path: ["reserveLlmModelId"], message: expect.stringContaining("відрізнятися") },
    ]);
  });

  it("rejects a minimum above the maximum", () => {
    const result = settingsSchema.safeParse({ ...DEFAULT_SETTINGS, minShotDurationSec: 7 });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["maxShotDurationSec"]);
  });

  it("rejects unknown fields, including the concurrency limit", () => {
    expect(settingsSchema.safeParse({ ...DEFAULT_SETTINGS, concurrency: 10 }).success).toBe(false);
  });

  it.each([
    ["below the range", { minShotDurationSec: 0 }, "Мінімальна тривалість шоту"],
    ["above the range", { maxShotDurationSec: 61 }, "Максимальна тривалість шоту"],
    ["a missing value", { wordsPerSecond: undefined }, "Темп мовлення"],
    ["a wrong type", { wordsPerSecond: "fast" }, "Темп мовлення"],
    ["a fraction", { llmCorrectionAttempts: 1.5 }, "Кількість виправлень"],
    ["too many corrections", { llmCorrectionAttempts: 6 }, "Кількість виправлень"],
    ["a missing model", { llmModelId: undefined }, "Виберіть модель"],
    ["an empty model", { llmModelId: "" }, "Виберіть модель"],
    ["an empty reserve model", { reserveLlmModelId: "" }, "Виберіть запасну модель"],
    ["an unknown field", { concurrency: 10 }, "Невідомі налаштування"],
  ])("explains %s in Ukrainian", (_case, change, expected) => {
    const messages = errorMessages({ ...DEFAULT_SETTINGS, ...change });

    expect(messages[0]).toContain(expected);
    for (const message of messages) expect(message).not.toMatch(ENGLISH_ZOD_TEXT);
  });

  it("writes the limits with a decimal comma", () => {
    expect(errorMessages({ ...DEFAULT_SETTINGS, wordsPerSecond: 11 })).toEqual([
      "Темп мовлення, слів за секунду: вкажіть число від 0,5 до 10",
    ]);
    expect([2.5, -0.25, 10].map(formatNumber)).toEqual(["2,5", "-0,25", "10"]);
  });

  it("explains a body that is not an object in Ukrainian", () => {
    expect(errorMessages(null)).toEqual([expect.stringContaining("некоректний формат")]);
  });
});
