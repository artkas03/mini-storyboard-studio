import type { Shot, ValidationIssue } from "../domain.ts";
import type { Settings } from "../settings.ts";
import { countWords, formatNumber, maxWords } from "./words.ts";

export type ShotLimits = Pick<
  Settings,
  "minShotDurationSec" | "maxShotDurationSec" | "wordsPerSecond"
>;

export function checkShot(
  shot: Pick<Shot, "duration" | "characters" | "line">,
  limits: ShotLimits,
  characterIds: readonly string[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const { minShotDurationSec: min, maxShotDurationSec: max, wordsPerSecond } = limits;

  if (!(shot.duration >= min && shot.duration <= max)) {
    issues.push({
      code: "duration_out_of_range",
      message: `Тривалість ${formatNumber(shot.duration)} с, а має бути від ${formatNumber(min)} до ${formatNumber(max)} с`,
      actual: shot.duration,
      limit: `${min}-${max}`,
    });
  }

  const mentioned = new Set(shot.characters);
  if (shot.line) mentioned.add(shot.line.speaker);

  for (const id of mentioned) {
    if (characterIds.includes(id)) continue;

    issues.push({
      code: "unknown_character",
      message: `Персонажа «${id}» немає у списку`,
      actual: id,
      limit: characterIds.join(", "),
    });
  }

  if (shot.line) {
    const words = countWords(shot.line.text);
    const limit = maxWords(shot.duration, wordsPerSecond);

    if (words > limit) {
      issues.push({
        code: "line_too_long",
        message: `Репліка задовга: ${words} / ${limit} слів для ${formatNumber(shot.duration)} с`,
        actual: words,
        limit,
      });
    }
  }

  return issues;
}
