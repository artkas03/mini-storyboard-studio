import {
  type Character,
  checkShot,
  countWords,
  editEffect,
  formatNumber,
  maxWords,
  type ShotLimits,
  type ShotView,
  toNameKey,
  type UpdateShot,
  updateShotSchema,
  type ValidationIssue,
} from "@storyboard/shared";
import { parseNumber } from "../lib/number.ts";
import { TEXTS } from "../texts.ts";
import { activeTake, hasCurrentImage, isStale, losesPicture } from "./shotState.ts";

export const EDIT_FIELDS = ["duration", "characters", "action", "line"] as const;
export type EditField = (typeof EDIT_FIELDS)[number];
export type FieldErrors = Partial<Record<EditField, string>>;

export interface EditDraft {
  /** As it was typed. */
  duration: string;
  action: string;
  /** Empty when nobody speaks. */
  speaker: string;
  text: string;
  characters: string[];
}

export function toDraft(shot: ShotView): EditDraft {
  return {
    duration: formatNumber(shot.duration),
    action: shot.action,
    speaker: shot.line?.speaker ?? "",
    text: shot.line?.text ?? "",
    characters: shot.characters,
  };
}

function toFields({ duration, action, speaker, text, characters }: EditDraft) {
  return {
    duration: parseNumber(duration),
    action: action.trim(),
    line: speaker ? { speaker, text: text.trim() } : null,
    characters,
  };
}

/** Broken limits, found by the same function that the server uses. */
export function limitErrors(
  draft: EditDraft,
  limits: ShotLimits,
  characters: readonly Character[],
): FieldErrors {
  const fields = toFields(draft);
  const errors: FieldErrors = {};
  if (Number.isNaN(fields.duration)) return errors;

  // Those with a twin in the list need no message: a button replaces them.
  const names = [...draft.characters, draft.speaker];
  const known = names.filter((name) => twinsOf([name], characters).length > 0);
  const ids = [...characters.map((c) => c.id), ...known];
  for (const issue of checkShot(fields, limits, ids)) {
    errors[fieldOf(issue, draft)] ??= issue.message;
  }

  return errors;
}

function fieldOf({ code, actual }: ValidationIssue, draft: EditDraft): EditField {
  if (code === "duration_out_of_range") return "duration";
  if (code === "unknown_character" && draft.characters.some((id) => id === actual)) {
    return "characters";
  }

  return "line";
}

/** Fields that are empty or not a number. */
export function missingErrors(draft: EditDraft): FieldErrors {
  const parsed = updateShotSchema.safeParse(toFields(draft));
  const errors: FieldErrors = {};

  for (const { path, message } of parsed.error?.issues ?? []) {
    const field = path[0];
    if (isEditField(field)) errors[field] ??= message;
  }

  return errors;
}

function isEditField(value: unknown): value is EditField {
  return EDIT_FIELDS.some((field) => field === value);
}

/**
 * Only what Anya changed. A sent `line` clears the remarks of the breakdown, so an
 * untouched one is sent only when she accepts it.
 */
export function changedFields(shot: ShotView, draft: EditDraft, acceptLine = false): UpdateShot {
  const { duration, action, line, characters } = toFields(draft);
  const edit: UpdateShot = {};

  if (duration !== shot.duration) edit.duration = duration;
  if (action !== shot.action.trim()) edit.action = action;
  if (acceptLine || !isSameLine(line, shot.line)) edit.line = line;
  if (!isSameSet(characters, shot.characters)) edit.characters = characters;

  return edit;
}

/** What saving takes away; null when nothing. */
export function lossNote(
  shot: ShotView,
  edit: UpdateShot,
  characters: readonly Character[],
): string | null {
  const effect = editEffect(shot, edit);
  if (effect === "none") return null;

  const losses = [
    shot.approvedTakeId !== null && TEXTS.edit.losesApproval,
    (effect === "outdates_takes" || losesPicture(shot, characters)) && pictureLoss(shot),
  ];
  return losses.filter(Boolean).join(" ") || null;
}

/** A take that only waits in the queue follows the edit, so it is not lost. */
function pictureLoss(shot: ShotView): string | null {
  if (hasCurrentImage(shot)) return TEXTS.edit.outdatesPicture;

  const active = activeTake(shot);
  const isLost = active?.status === "generating" && !isStale(active, shot);
  return isLost ? TEXTS.edit.outdatesGenerating : null;
}

/** Also a line that was typed and then hidden by "silent": it is not a change of the shot. */
export function hasUnsavedText(shot: ShotView, draft: EditDraft): boolean {
  const isLineTyped = draft.text.trim() !== (shot.line?.text ?? "");
  return isLineTyped || Object.keys(changedFields(shot, draft)).length > 0;
}

/** The AI put someone in the shot who was not in the list then, and is there by now. */
function twinOf(name: string, characters: readonly Character[]): Character | undefined {
  if (characters.some(({ id }) => id === name)) return undefined;
  return characters.find((character) => toNameKey(character.name) === toNameKey(name));
}

/** The listed characters that such names mean. */
export function twinsOf(names: readonly string[], characters: readonly Character[]): Character[] {
  return characters.filter(({ id }) => names.some((name) => twinOf(name, characters)?.id === id));
}

/** Puts the listed character in place of the name, in the frame and as the speaker. */
export function withTwin(
  draft: EditDraft,
  twin: Character,
  characters: readonly Character[],
): Pick<EditDraft, "characters" | "speaker"> {
  const swap = (name: string) => (twinOf(name, characters)?.id === twin.id ? twin.id : name);
  return { characters: [...new Set(draft.characters.map(swap))], speaker: swap(draft.speaker) };
}

/** The value of a field as a person reads it. */
export function describe(
  { duration, action, line, characters: ids }: ShotView,
  field: EditField,
  characters: readonly Character[],
): string {
  const nameOf = (id: string) => characters.find((c) => c.id === id)?.name ?? id;

  switch (field) {
    case "duration":
      return formatNumber(duration);
    case "action":
      return action;
    case "line":
      return line ? `${nameOf(line.speaker)}: ${line.text}` : TEXTS.edit.silent;
    case "characters":
      return ids.map(nameOf).join(", ");
  }
}

function isSameLine(a: ShotView["line"], b: ShotView["line"]): boolean {
  return a?.speaker === b?.speaker && a?.text === b?.text;
}

function isSameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

export interface WordCount {
  count: number;
  limit: number;
}

export function wordCount(draft: EditDraft, { wordsPerSecond }: ShotLimits): WordCount {
  const { duration, line } = toFields(draft);

  return {
    count: line ? countWords(line.text) : 0,
    limit: Number.isNaN(duration) ? 0 : maxWords(duration, wordsPerSecond),
  };
}

/** The shortest whole duration that fits the line; null when no allowed one does. */
export function fittingDuration(
  count: number,
  { minShotDurationSec, maxShotDurationSec, wordsPerSecond }: ShotLimits,
): number | null {
  for (let s = Math.ceil(minShotDurationSec); s <= maxShotDurationSec; s++) {
    if (maxWords(s, wordsPerSecond) >= count) return s;
  }

  return null;
}
