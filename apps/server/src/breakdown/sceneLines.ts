import {
  type Character,
  isDirection,
  shorten,
  splitWords,
  startsUnlistedSpeech,
  startsWithName,
  type ValidationIssue,
} from "@storyboard/shared";
import type { CheckContext, ShotDraft } from "./answer.ts";

type Scene = Pick<CheckContext, "sourceText" | "characters">;

/** Shorter lines, such as "No.", may stand in an action by chance. */
const MIN_WORDS_TO_RECOGNISE = 3;

/** Empty lines stay: they separate speech from action. */
export function numberLines({ sourceText, characters }: Scene): string {
  let number = 0;
  return unwrapLines(sourceText, characters)
    .map((line) => (line ? `${++number}| ${line}` : ""))
    .join("\n");
}

/**
 * Pasted text may be wrapped in the middle of a sentence. With a number on every such
 * line the model would split speech there, not at a pause.
 */
function unwrapLines(sourceText: string, characters: readonly Character[]): string[] {
  const lines: string[] = [];

  for (const line of sourceText.split(/\r?\n/).map((text) => text.trim())) {
    const previous = lines.at(-1);
    const isContinued =
      previous &&
      /^\p{Ll}/u.test(line) &&
      !startsWithName(line) &&
      !isDirection(previous, characters);

    if (isContinued) lines[lines.length - 1] = `${previous} ${line}`;
    else lines.push(line);
  }

  return lines;
}

interface MissingLines {
  issues: ValidationIssue[];
  words: number;
}

/**
 * Finds parts of the scene that no shot claims to cover. The dialogue check knows only
 * the speech of listed characters; this one finds lost action and other people's words.
 */
export function findMissingLines(
  { sourceText, characters }: Scene,
  drafts: readonly Pick<ShotDraft, "action" | "line">[],
  /** Line numbers that each shot claims. Numbers outside the scene mean nothing. */
  sources: readonly (readonly number[])[],
  /** Speech whose loss the dialogue check reports itself. */
  checkedSpeech: string,
): MissingLines {
  const lines = unwrapLines(sourceText, characters).filter(Boolean);
  const claimed = new Set(sources.flat());

  // Not a single valid number says nothing about the scene.
  if (!lines.some((_, i) => claimed.has(i + 1))) return { issues: [], words: 0 };

  const spoken = drafts.map(({ line }) => line?.text ?? "").join(" ");
  const shown = [spoken, ...drafts.map(({ action }) => action)].map(toKeys);
  const checked = toKeys(checkedSpeech);

  const isMissing = (line: string, i: number) => {
    if (claimed.has(i + 1) || isDirection(line, characters)) return false;

    const words = toKeys(withoutCue(line));
    const isChecked = !startsUnlistedSpeech(line, characters) && contains(checked, words);
    // The model may forget a number, although the words are there.
    const isShown =
      words.length >= MIN_WORDS_TO_RECOGNISE && shown.some((text) => contains(text, words));

    return !isChecked && !isShown;
  };

  const parts = joinNeighbours(lines, isMissing);
  return {
    issues: parts.map((text) => ({
      code: "text_missing",
      message: `Схоже, жоден шот не показує цю частину сцени: «${shorten(text)}»`,
      actual: text,
    })),
    words: parts.reduce((sum, text) => sum + splitWords(text).length, 0),
  };
}

function toKeys(text: string): string[] {
  return splitWords(text).map(({ key }) => key);
}

/** Only the spoken words of "MAYA (quietly): Yes." or "MAYA — Yes." */
function withoutCue(line: string): string {
  return line.replace(/\([^)]*\)/g, " ").replace(/^[^:—]{1,40}(?::|\s—\s)/, "");
}

function contains(text: readonly string[], words: readonly string[]): boolean {
  return text.some((_, start) => words.every((word, i) => text[start + i] === word));
}

function joinNeighbours(
  lines: readonly string[],
  isMissing: (line: string, index: number) => boolean,
): string[] {
  const parts: string[][] = [];
  let current: string[] | null = null;

  lines.forEach((line, i) => {
    if (!isMissing(line, i)) {
      current = null;
      return;
    }
    if (!current) parts.push((current = []));
    current.push(line);
  });

  return parts.map((part) => part.join(" "));
}
