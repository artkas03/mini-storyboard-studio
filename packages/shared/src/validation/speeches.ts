import type { Character } from "../domain.ts";
import { splitWords, toNameKey } from "./words.ts";

export interface Speech {
  /** Character id. */
  speaker: string;
  /**
   * The first paragraph is certainly spoken. A script does not mark whether the next
   * ones continue the speech or describe action, so they are only possible speech.
   */
  paragraphs: string[];
}

/** What a character may be called, or their speeches would not be found in a scene. */
export const NAME_PATTERN = String.raw`\p{L}[\p{L}\p{N} .'’‘-]{0,40}`;

// Pasted text may keep Markdown bold: "**CLAIRE**" or "**CLAIRE:** text".
const GAP = String.raw`[\s*]*`;
const MARKS = String.raw`(?:\([^)]*\)${GAP})*`;
const NAME = String.raw`\**(${NAME_PATTERN}?)${GAP}${MARKS}`;
const CUE_WITH_TEXT = new RegExp(`^${NAME}:${GAP}(.*)$`, "u");
const CUE_ALONE = new RegExp(`^${NAME}$`, "u");
const SCENE_HEADING = /^\**(?:INT|EXT|I\/E)[. /]/;
const ANY_CASE_HEADING = new RegExp(SCENE_HEADING, "i");

/**
 * Finds speeches of listed characters: "NAME: text" or NAME alone on a line, with any
 * number of marks such as "(O.S.) (CONT'D)" and an optional empty line after the name.
 */
export function parseDialogue(sourceText: string, characters: readonly Character[]): Speech[] {
  const byName = new Map(characters.map((c) => [toNameKey(c.name), c]));
  const speeches: { character: Character; paragraphs: string[][] }[] = [];
  let current: string[][] | null = null;

  const lines = toLines(sourceText);
  const isStranger = createStrangerTest(lines, characters);

  for (const [i, line] of lines.entries()) {
    const isNewParagraph = current !== null && current.length > 1 && current.at(-1)?.length === 0;

    if (line === "") {
      if (current?.at(-1)?.some((text) => text !== "")) current.push([]);
      continue;
    }

    const cue = readCue(line);
    const { name, text, isUpper } = cue;
    const character = byName.get(toNameKey(name));

    if (character && (text !== null || isUpper)) {
      current = [[text ?? ""]];
      speeches.push({ character, paragraphs: current });
    } else if (isUpper && (text !== null || isNewParagraph)) {
      // Someone outside the character list, or a direction such as "CUT TO:".
      current = null;
    } else if (SCENE_HEADING.test(line)) {
      current = null;
    } else if (current && isStranger(cue)) {
      // May still be the character's own "Note: ...", so it is possible speech.
      current.push([line]);
    } else if (isUpper && current && standsBetweenSentences(current.at(-1)?.at(-1), lines[i + 1])) {
      // Probably another speaker's name, so from here on it is only possible speech.
      current.push([line]);
    } else {
      current?.at(-1)?.push(line);
    }
  }

  const nameKeys = [...byName.keys()];
  return speeches
    .map(({ character, paragraphs }) => ({
      speaker: character.id,
      paragraphs: dropAction(paragraphs.map(toText).filter(Boolean), character.name, nameKeys),
    }))
    .filter(({ paragraphs }) => paragraphs.length > 0);
}

export interface UnlistedSpeech {
  /** As written in the scene. May turn out to be a direction such as "LATER". */
  name: string;
  text: string;
}

/** What people outside the character list say: a name in capitals and one paragraph after it. */
export function parseUnlistedSpeeches(
  sourceText: string,
  characters: readonly Character[],
): UnlistedSpeech[] {
  const speeches: { name: string; lines: string[] }[] = [];
  let current: string[] | null = null;

  const allLines = toLines(sourceText);
  const isStranger = createStrangerTest(allLines, characters);

  for (const line of allLines) {
    const cue = readCue(line);
    const { name, text, isUpper } = cue;

    if (line === "") {
      if (current?.length) current = null;
    } else if (isListed(name, characters) || SCENE_HEADING.test(line)) {
      current = null;
    } else if (isUpper || isStranger(cue)) {
      current = text ? [text] : [];
      speeches.push({ name, lines: current });
    } else {
      current?.push(line);
    }
  }

  return speeches
    .map(({ name, lines }) => ({ name, text: toText(lines) }))
    .filter(({ text }) => text !== "");
}

/** Such as "WAITER: Your wine." when no listed character is called that. */
export function startsUnlistedSpeech(line: string, characters: readonly Character[]): boolean {
  const { name, text, isUpper } = readCue(line.normalize("NFC").trim());
  return (isUpper || TITLE_CASE_NAME.test(name)) && Boolean(text) && !isListed(name, characters);
}

/** Such as "maya: Hi." or "Waiter: Your wine.", whoever is in the character list. */
export function startsWithName(line: string): boolean {
  return Boolean(readCue(line.normalize("NFC").trim()).text);
}

/** The stranger's name if a paragraph of a listed character looks like "Waiter: Your wine." */
export function findStranger(paragraph: string): string | null {
  const { name, text } = readCue(paragraph);
  return text && (TITLE_CASE_NAME.test(name) || LOWER_CASE_NAME.test(name)) ? name : null;
}

/** Nothing to show or say: a heading, a direction, a name alone or a mark such as "(quietly)". */
export function isDirection(line: string, characters: readonly Character[]): boolean {
  const text = toText([line.normalize("NFC")]);
  if (splitWords(text).length === 0 || ANY_CASE_HEADING.test(text)) return true;

  const cue = readCue(text);
  if (cue.text !== null) return cue.text === "";
  if (isListed(cue.name, characters)) return true;

  // A shouted sentence usually has its mark: "GET OUT!"
  return text === text.toUpperCase() && !/[!?]["'”’»)*]*$/.test(text);
}

const TITLE_CASE_NAME = /^\p{Lu}[^\s]*(?: \p{Lu}[^\s]*){0,2}$/u;
const LOWER_CASE_NAME = /^\p{Ll}[^\s]*$/u;

/**
 * Names in capitals are known by themselves. "Waiter: ..." is taken for a name only if
 * the scene writes its listed characters the same way, as in "Maya: ...".
 */
function createStrangerTest(
  lines: readonly string[],
  characters: readonly Character[],
): (cue: Cue) => boolean {
  const listed = lines
    .map(readCue)
    .filter(({ name, text }) => text !== null && isListed(name, characters));
  const styles = [TITLE_CASE_NAME, LOWER_CASE_NAME].filter((style) =>
    listed.some(({ name, isUpper }) => !isUpper && style.test(name)),
  );

  return ({ name, text, isUpper }) =>
    text !== null &&
    !isUpper &&
    !isListed(name, characters) &&
    styles.some((style) => style.test(name));
}

interface Cue {
  /** Empty if the line cannot be a cue. */
  name: string;
  /** What follows the colon; null without a colon. */
  text: string | null;
  isUpper: boolean;
}

function readCue(line: string): Cue {
  const withText = CUE_WITH_TEXT.exec(line);
  const name = (withText ?? CUE_ALONE.exec(line))?.[1] ?? "";
  return {
    name,
    text: withText?.[2] ?? null,
    isUpper: name !== "" && name === name.toUpperCase(),
  };
}

function isListed(name: string, characters: readonly Character[]): boolean {
  const key = toNameKey(name);
  return characters.some((c) => toNameKey(c.name) === key);
}

function toLines(sourceText: string): string[] {
  return sourceText.normalize("NFC").split(/\r?\n/).map((line) => line.trim());
}

/** Tells a name from a shouted word, which usually stands in the middle of a sentence. */
function standsBetweenSentences(before = "", after = ""): boolean {
  return /[.!?…]["'”’»)*]*$/.test(before) && after !== "" && !/^\p{Ll}/u.test(after);
}

function toText(lines: readonly string[]): string {
  return lines
    .join(" ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** People rarely name themselves, so a later paragraph with the speaker's name is action. */
function dropAction(paragraphs: string[], speakerName: string, nameKeys: string[]): string[] {
  const speaker = toNameKey(speakerName);
  // Anna may well mention Anna Maria.
  const longerNames = nameKeys.filter((key) => key !== speaker && mentions(key, speaker));

  const action = paragraphs.findIndex((text, i) => {
    if (i === 0) return false;
    const others = longerNames.reduce((rest, key) => rest.replaceAll(key, " "), toNameKey(text));
    return mentions(others, speaker);
  });

  return action < 0 ? paragraphs : paragraphs.slice(0, action);
}

function mentions(text: string, nameKey: string): boolean {
  const escaped = nameKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(text);
}
