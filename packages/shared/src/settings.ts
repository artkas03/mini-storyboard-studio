import { z } from "zod";
import { formatNumber } from "./validation/words.ts";

/** App-wide and deliberately not a setting. */
export const MAX_CONCURRENT_GENERATIONS = 3;

const rangeError = (name: string, min: number, max: number) =>
  `${name}: вкажіть число від ${formatNumber(min)} до ${formatNumber(max)}`;

function numberInRange(name: string, min: number, max: number) {
  const error = rangeError(name, min, max);
  return z.number(error).min(min, error).max(max, error);
}

function integerInRange(name: string, min: number, max: number) {
  const error = `${rangeError(name, min, max)} без дробової частини`;
  return z.int(error).min(min, error).max(max, error);
}

export const settingsSchema = z
  .strictObject(
    {
      minShotDurationSec: numberInRange("Мінімальна тривалість шоту", 1, 60),
      maxShotDurationSec: numberInRange("Максимальна тривалість шоту", 1, 60),
      wordsPerSecond: numberInRange("Темп мовлення, слів за секунду", 0.5, 10),
      /** How many times the LLM is asked to correct its answer after the first request. */
      llmCorrectionAttempts: integerInRange("Кількість виправлень", 0, 5),
      /** One of the saved models. */
      llmModelId: z.string("Виберіть модель").min(1, "Виберіть модель"),
      /** Takes over when the main model is overloaded or silent. Null when there is none. */
      reserveLlmModelId: z
        .string("Виберіть запасну модель")
        .min(1, "Виберіть запасну модель")
        .nullable()
        .default(null),
    },
    {
      error: (issue) =>
        issue.code === "unrecognized_keys"
          ? `Невідомі налаштування: ${issue.keys.join(", ")}. Приберіть їх і збережіть ще раз.`
          : "Налаштування мають некоректний формат. Оновіть сторінку і спробуйте ще раз.",
    },
  )
  .refine((s) => s.minShotDurationSec <= s.maxShotDurationSec, {
    path: ["maxShotDurationSec"],
    error: "Максимальна тривалість не може бути меншою за мінімальну",
  })
  .refine((s) => s.reserveLlmModelId !== s.llmModelId, {
    path: ["reserveLlmModelId"],
    error: "Запасна модель має відрізнятися від основної. Виберіть іншу або вимкніть запасну.",
  });

export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  minShotDurationSec: 2,
  maxShotDurationSec: 6,
  wordsPerSecond: 2.5,
  llmCorrectionAttempts: 2,
  llmModelId: "default",
  reserveLlmModelId: null,
};
