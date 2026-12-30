import type { Character, ShotLine, ValidationIssue } from "../domain.ts";
import {
  findStranger,
  parseDialogue,
  parseUnlistedSpeeches,
  type UnlistedSpeech,
} from "./speeches.ts";
import { shorten, splitWords, type Word } from "./words.ts";

export {
  isDirection,
  NAME_PATTERN,
  parseDialogue,
  type Speech,
  startsUnlistedSpeech,
  startsWithName,
} from "./speeches.ts";

interface SourceWord extends Word {
  /** Null when the scene has no recognisable cues, so the speaker is unknown. */
  speaker: string | null;
  /** A shot line may not run from one speech to another. */
  speech: number;
  paragraph: number;
  /** Set for "Your wine" in the paragraph "Waiter: Your wine": these are not the speaker's words. */
  stranger: string | null;
}

export interface DialogueCheck {
  /** Same length and order as the input lines. */
  shotIssues: ValidationIssue[][];
  sceneIssues: ValidationIssue[];
  /** For the user only: there is nothing the model could correct. */
  sceneWarnings: ValidationIssue[];
  /** Spoken words of the scene that no shot has, not even in a changed form. */
  lostWords: number;
  /** Speech of the scene that a shot has or that `sceneIssues` names as lost. */
  checkedSpeech: string;
}

const NOT_CHECKED: ValidationIssue = {
  code: "text_not_checked",
  message:
    "Не вдалося розпізнати, де в тексті сцени репліки, тому їх не звірено повністю. Перевірте самостійно, чи нічого не загубилося і чи правильно вказано, хто говорить.",
};

/**
 * Checks that shot lines repeat the scene's words: none lost, changed, reordered or
 * given to another character. Punctuation and case are ignored, so a speech can be
 * split at any pause.
 */
export function checkDialogue(
  sourceText: string,
  lines: readonly (ShotLine | null)[],
  characters: readonly Character[],
): DialogueCheck {
  const speeches = parseDialogue(sourceText, characters);

  // Without recognisable cues we can still prove that lines come from the scene,
  // but cannot tell which words of the scene are speech and must not be lost.
  const canDetectLoss = speeches.length > 0;
  const source = toSourceWords(
    canDetectLoss ? speeches : [{ speaker: null, paragraphs: [sourceText] }],
  );

  // An unlisted speaker is reported by checkShot; their words are not in `source`.
  const names = new Map(characters.map((c) => [c.id, c.name]));
  const listedLines = lines.map((line) => (line && names.has(line.speaker) ? line : null));

  // Without recognisable cues a name in capitals may well be a listed character's.
  const unlisted = canDetectLoss ? parseUnlistedSpeeches(sourceText, characters) : [];

  const { shotIssues, covered, changed } = matchLines(source, listedLines, names, unlisted);
  const { lost, lostWords, checkedSpeech } = canDetectLoss
    ? explainGaps(source, covered, changed)
    : { lost: [], lostWords: 0, checkedSpeech: "" };

  const hasLines = lines.some((line) => line !== null);
  const sceneWarnings = !canDetectLoss && hasLines ? [NOT_CHECKED] : [];

  return { shotIssues, sceneIssues: lost, sceneWarnings, lostWords, checkedSpeech };
}

function toSourceWords(
  speeches: readonly { speaker: string | null; paragraphs: readonly string[] }[],
): SourceWord[] {
  return speeches.flatMap(({ speaker, paragraphs }, speech) =>
    paragraphs.flatMap((text, paragraph) => {
      const stranger = paragraph > 0 ? findStranger(text) : null;
      const nameLength = splitWords(stranger ?? "").length;

      return splitWords(text).map((word, i) => ({
        ...word,
        speaker,
        speech,
        paragraph,
        stranger: i < nameLength ? null : stranger,
      }));
    }),
  );
}

interface ChangedLine {
  issue: ValidationIssue;
  words: number;
  /** Where in the scene the original text was expected. */
  at: number;
}

function matchLines(
  source: readonly SourceWord[],
  lines: readonly (ShotLine | null)[],
  names: ReadonlyMap<string, string>,
  unlisted: readonly UnlistedSpeech[],
) {
  const shotIssues: ValidationIssue[][] = lines.map(() => []);
  const covered = source.map(() => false);
  const changed: ChangedLine[] = [];
  const unlistedWords = unlisted.map(({ name, text }) => ({ name, words: splitWords(text) }));
  let cursor = 0;

  // A line such as "..." has nothing to compare. Words it replaced are found as lost.
  const spoken = lines
    .flatMap((line, index) => (line ? [{ line, index, run: splitWords(line.text) }] : []))
    .filter(({ run }) => run.length > 0);

  spoken.forEach(({ line, index, run }, i) => {
    const start = finishesParagraph(source, spoken.slice(i), cursor)
      ? cursor
      : findLine(source, run, line.speaker, cursor);
    // Whoever has already said "Note:" goes on with their own words.
    const continues = covered[start - 1] === true;
    const outsider =
      (continues ? null : source[start]?.stranger) ??
      (start < 0 && unlistedWords.find(({ words }) => containsRun(words, run))?.name);
    if (outsider) {
      shotIssues[index]?.push({
        code: "wrong_speaker",
        message: `У сцені цю репліку каже ${outsider}, а такого персонажа немає у списку`,
        actual: line.text,
        limit: outsider,
      });
      return;
    }

    if (start < 0) {
      const issue: ValidationIssue = {
        code: "text_changed",
        message: "Текст репліки відрізняється від сцени",
        actual: line.text,
      };
      shotIssues[index]?.push(issue);
      changed.push({ issue, words: run.length, at: cursor });
      return;
    }

    covered.fill(true, start, start + run.length);

    const speaker = source[start]?.speaker ?? line.speaker;
    if (speaker !== line.speaker) {
      shotIssues[index]?.push({
        code: "wrong_speaker",
        message: `У сцені цю репліку каже ${names.get(speaker) ?? speaker}`,
        actual: line.text,
        limit: speaker,
      });
    } else if (start < cursor) {
      shotIssues[index]?.push({
        code: "text_out_of_order",
        message: "Репліка повторюється або стоїть не на своєму місці",
        actual: line.text,
      });
    }

    cursor = Math.max(cursor, start + run.length);
  });

  return { shotIssues, covered, changed };
}

function containsRun(words: readonly Word[], run: readonly Word[]): boolean {
  return words.some((_, start) => run.every(({ key }, i) => words[start + i]?.key === key));
}

type Accept = (word: SourceWord) => boolean;

const isSpokenBy =
  (speaker: string): Accept =>
  (word) =>
    word.speaker === null || word.speaker === speaker;

/**
 * Whether the next lines continue from the cursor up to the end of a paragraph. This
 * tells a continued speech from action that only starts with the same words.
 */
function finishesParagraph(
  source: readonly SourceWord[],
  lines: readonly { line: ShotLine; run: readonly Word[] }[],
  cursor: number,
): boolean {
  let position = cursor;

  for (const { line, run } of lines) {
    if (!matchesAt(source, run, position, isSpokenBy(line.speaker))) return false;
    position += run.length;

    const last = source[position - 1];
    const next = source[position];
    if (last?.speech !== next?.speech || last?.paragraph !== next?.paragraph) return true;
  }

  return false;
}

/** The most likely place of a line in the scene, or -1. Places after the cursor go first. */
function findLine(
  source: readonly SourceWord[],
  run: readonly Word[],
  speaker: string,
  cursor: number,
): number {
  const isOwn = isSpokenBy(speaker);
  const isSpoken: Accept = (word) => word.paragraph === 0;
  const isOwnSpoken: Accept = (word) => isOwn(word) && isSpoken(word);

  // Certain speech goes before possible speech, or a short line could match action text.
  // Another character's possible speech is not searched: it may be action.
  const attempts: [from: number, accept: Accept][] = [
    [cursor, isOwnSpoken],
    [cursor, isOwn],
    [cursor, isSpoken],
    [0, isOwn],
    [0, isSpoken],
  ];

  for (const [from, accept] of attempts) {
    const start = findRun(source, run, from, accept);
    if (start >= 0) return start;
  }

  return -1;
}

function findRun(
  source: readonly SourceWord[],
  run: readonly Word[],
  from: number,
  accept: Accept,
): number {
  for (let start = from; start + run.length <= source.length; start++) {
    if (matchesAt(source, run, start, accept)) return start;
  }

  return -1;
}

function matchesAt(
  source: readonly SourceWord[],
  run: readonly Word[],
  start: number,
  accept: Accept,
): boolean {
  const speech = source[start]?.speech;

  return run.every(({ key }, i) => {
    const word = source[start + i];
    return word !== undefined && word.key === key && word.speech === speech && accept(word);
  });
}

/** A gap left by a changed line completes that line's issue; any other gap is lost text. */
function explainGaps(
  source: readonly SourceWord[],
  covered: readonly boolean[],
  changed: readonly ChangedLine[],
): { lost: ValidationIssue[]; lostWords: number; checkedSpeech: string } {
  const optional = findUnusedParagraphs(source, covered);
  const lost: ValidationIssue[] = [];
  const checked = optional.map((isOptional) => !isOptional);
  let lostWords = 0;

  const expectedAt = changed.map(({ at }) => {
    let position = at;
    while (optional[position]) position++;
    return position;
  });

  for (const { start, end } of findGaps(covered.map((isCovered, i) => isCovered || !!optional[i]))) {
    const words = source.slice(start, end);
    const text = words.map((word) => word.raw).join(" ");
    const owners = changed.filter((_, i) => {
      const at = expectedAt[i] ?? -1;
      return at >= start && at < end;
    });

    // The changed line may stand for other words than these, so they are not certain.
    if (owners.length > 0) checked.fill(false, start, end);

    for (const { issue } of owners) {
      issue.limit = text;
      issue.message = `Текст репліки відрізняється від сцени. У сцені: «${text}»`;
    }

    if (owners.length === 0) {
      lost.push({
        code: "text_missing",
        message: `Жоден шот не містить слів зі сцени: «${shorten(text)}»`,
        actual: text,
      });
    }

    const changedWords = owners.reduce((sum, owner) => sum + owner.words, 0);
    lostWords += Math.max(0, words.length - changedWords);
  }

  const checkedSpeech = source
    .filter((_, i) => checked[i])
    .map((word) => word.raw)
    .join(" ");

  return { lost, lostWords, checkedSpeech };
}

/**
 * Possible speech counts as speech up to the last paragraph that a shot uses.
 * Whatever comes after it is taken for action, so nobody has to say it.
 */
function findUnusedParagraphs(
  source: readonly SourceWord[],
  covered: readonly boolean[],
): boolean[] {
  const lastUsed = new Map<number, number>();
  source.forEach(({ speech, paragraph }, i) => {
    if (covered[i]) lastUsed.set(speech, Math.max(paragraph, lastUsed.get(speech) ?? 0));
  });

  return source.map(({ speech, paragraph }) => paragraph > (lastUsed.get(speech) ?? 0));
}

function findGaps(covered: readonly boolean[]): { start: number; end: number }[] {
  const gaps: { start: number; end: number }[] = [];
  let start = covered.indexOf(false);

  while (start >= 0) {
    const next = covered.indexOf(true, start);
    const end = next < 0 ? covered.length : next;

    gaps.push({ start, end });
    start = covered.indexOf(false, end);
  }

  return gaps;
}
