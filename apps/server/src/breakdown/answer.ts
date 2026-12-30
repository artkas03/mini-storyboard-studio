import {
  type Character,
  checkDialogue,
  checkShot,
  type Settings,
  type Shot,
  toNameKey,
  type ValidationIssue,
} from "@storyboard/shared";
import { z } from "zod";
import { findMissingLines } from "./sceneLines.ts";

const answerLineSchema = z.object({
  speaker: z.string().min(1).describe("Character name"),
  // May come back empty; toDrafts turns that into "nobody speaks".
  text: z.string(),
});

const answerShotSchema = z.object({
  duration: z.number().describe("Seconds"),
  characters: z.array(z.string()).describe("Names of listed characters visible in the shot"),
  action: z.string().min(1).describe("What the camera sees"),
  line: answerLineSchema.nullable().describe("Words spoken in this shot, or null"),
  location: z.string().min(1),
  timeOfDay: z.string().min(1),
  // A list, not a map: the Gemini docs do not describe maps with arbitrary keys.
  outfits: z.array(z.object({ character: z.string(), outfit: z.string().min(1) })),
  // Only for the check, not stored.
  source: z.array(z.number()).describe("Numbers of the scene lines that the shot covers"),
});
type AnswerShot = z.infer<typeof answerShotSchema>;

const answerSchema = z.object({ shots: z.array(answerShotSchema).min(1) });

const { $schema: _dialect, ...jsonSchema } = z.toJSONSchema(answerSchema);
export const answerJsonSchema: unknown = jsonSchema;

/** Unreadable line numbers are no reason to reject good shots. */
const receivedAnswerSchema = z.object({
  shots: z
    .array(answerShotSchema.extend({ source: answerShotSchema.shape.source.catch([]) }))
    .min(1),
});

export type ShotDraft = Pick<
  Shot,
  "duration" | "characters" | "action" | "line" | "location" | "timeOfDay" | "outfits"
>;

export interface CheckedShot {
  draft: ShotDraft;
  /** Recomputed on every read, so not stored. */
  limitIssues: ValidationIssue[];
  /** Stored with the shot. */
  textIssues: ValidationIssue[];
}

export type CheckedAnswer =
  | { usable: false; reason: string }
  | {
      usable: true;
      shots: CheckedShot[];
      sceneIssues: ValidationIssue[];
      /** Stored for the user, but not counted as problems or sent to the model. */
      sceneWarnings: ValidationIssue[];
      problems: number;
      lostWords: number;
    };

export interface CheckContext {
  sourceText: string;
  characters: readonly Character[];
  settings: Settings;
}

export function checkAnswer(raw: string, context: CheckContext): CheckedAnswer {
  const parsed = parseAnswer(raw);
  if ("error" in parsed) return { usable: false, reason: parsed.error };

  const { sourceText, characters, settings } = context;
  const drafts = toDrafts(parsed.shots, characters);

  const lines = drafts.map((draft) => draft.line);
  const dialogue = checkDialogue(sourceText, lines, characters);
  const missing = findMissingLines(
    context,
    drafts,
    parsed.shots.map((shot) => shot.source),
    dialogue.checkedSpeech,
  );
  const sceneIssues = [...dialogue.sceneIssues, ...missing.issues];

  const characterIds = characters.map((c) => c.id);
  const shots = drafts.map((draft, i) => ({
    draft,
    limitIssues: checkShot(draft, settings, characterIds),
    textIssues: dialogue.shotIssues[i] ?? [],
  }));

  const problems = shots.reduce(
    (sum, shot) => sum + shot.limitIssues.length + shot.textIssues.length,
    sceneIssues.length,
  );

  return {
    usable: true,
    shots,
    sceneIssues,
    sceneWarnings: dialogue.sceneWarnings,
    problems,
    lostWords: dialogue.lostWords + missing.words,
  };
}

function parseAnswer(raw: string): { shots: AnswerShot[] } | { error: string } {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { error: "The answer is not valid JSON." };
  }

  const parsed = receivedAnswerSchema.safeParse(json);
  return parsed.success ? parsed.data : { error: z.prettifyError(parsed.error) };
}

function toDrafts(shots: readonly AnswerShot[], characters: readonly Character[]): ShotDraft[] {
  // The model works with names: an id may be a long UUID that is easy to miscopy.
  const ids = new Map(characters.map((c) => [toNameKey(c.name), c.id]));
  const toId = (name: string) => ids.get(toNameKey(name)) ?? name;

  // Outfits carry over between shots until the answer changes them.
  const wearing = new Map(characters.map((c) => [c.id, c.outfit]));

  return shots.map(({ outfits, line, source: _source, ...shot }) => {
    for (const { character, outfit } of outfits) wearing.set(toId(character), outfit);

    const visible = [...new Set(shot.characters.map(toId))];
    const visibleOutfits = visible.flatMap((id) => {
      const outfit = wearing.get(id);
      return outfit ? [[id, outfit]] : [];
    });

    return {
      ...shot,
      characters: visible,
      line: line?.text.trim() ? { speaker: toId(line.speaker), text: line.text.trim() } : null,
      outfits: Object.fromEntries(visibleOutfits),
    };
  });
}
