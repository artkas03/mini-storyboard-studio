import { formatNumber, type Settings, settingsSchema } from "@storyboard/shared";
import { firstIssues } from "../lib/issues.ts";
import { parseNumber } from "../lib/number.ts";

export type SettingName = keyof Settings;
/** As it was typed. */
export type SettingsDraft = Record<Exclude<SettingName, "reserveLlmModelId">, string> &
  Pick<Settings, "reserveLlmModelId">;
export type SettingErrors = Partial<Record<SettingName, string>>;

interface NumberField {
  name: Exclude<SettingName, "llmModelId" | "reserveLlmModelId">;
  step: number;
}

export const NUMBER_FIELDS: readonly NumberField[] = [
  { name: "minShotDurationSec", step: 1 },
  { name: "maxShotDurationSec", step: 1 },
  { name: "wordsPerSecond", step: 0.1 },
  { name: "llmCorrectionAttempts", step: 1 },
];

export const SETTING_NAMES: readonly SettingName[] = [
  ...NUMBER_FIELDS.map(({ name }) => name),
  "llmModelId",
  "reserveLlmModelId",
];

export function toDraft(settings: Settings): SettingsDraft {
  const { llmModelId, reserveLlmModelId, ...numbers } = settings;

  return {
    minShotDurationSec: formatNumber(numbers.minShotDurationSec),
    maxShotDurationSec: formatNumber(numbers.maxShotDurationSec),
    wordsPerSecond: formatNumber(numbers.wordsPerSecond),
    llmCorrectionAttempts: formatNumber(numbers.llmCorrectionAttempts),
    llmModelId,
    reserveLlmModelId,
  };
}

/** Checks with the rules that the server uses. */
export function parseDraft(draft: SettingsDraft) {
  const { success, data, error } = settingsSchema.safeParse({
    minShotDurationSec: parseNumber(draft.minShotDurationSec),
    maxShotDurationSec: parseNumber(draft.maxShotDurationSec),
    wordsPerSecond: parseNumber(draft.wordsPerSecond),
    llmCorrectionAttempts: parseNumber(draft.llmCorrectionAttempts),
    llmModelId: draft.llmModelId,
    reserveLlmModelId: draft.reserveLlmModelId,
  });
  if (success) return { settings: data, errors: {} };

  return { settings: null, errors: firstIssues(error, SETTING_NAMES) };
}

export const isSame = (a: Settings, b: Settings) =>
  SETTING_NAMES.every((name) => a[name] === b[name]);
