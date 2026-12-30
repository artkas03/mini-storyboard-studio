import { z } from "zod";
import {
  type Character,
  characterSchema,
  sceneSchema,
  shotLineSchema,
  type Shot,
  shotSchema,
  type Take,
  takeSchema,
  validationIssueSchema,
} from "./domain.ts";
import { NAME_PATTERN } from "./validation/speeches.ts";

export const healthSchema = z.object({
  status: z.literal("ok"),
  llm: z.object({ configured: z.boolean() }),
});
export type Health = z.infer<typeof healthSchema>;

const UNKNOWN_FIELDS = "Запит містить зайві або некоректні дані. Оновіть сторінку.";

export const createSceneSchema = z.strictObject(
  {
    sourceText: z
      .string("Вставте текст сцени")
      .trim()
      .min(1, "Вставте текст сцени")
      .max(20_000, "Сцена задовга: не більше 20 000 символів"),
  },
  UNKNOWN_FIELDS,
);
export type CreateScene = z.infer<typeof createSceneSchema>;

/** `issues` joins stored breakdown issues with limits checked against current settings. */
export const shotViewSchema = shotSchema
  .omit({ breakdownIssues: true })
  .extend({
    issues: z.array(validationIssueSchema),
    /** Oldest first. */
    takes: z.array(takeSchema),
  });
export type ShotView = z.infer<typeof shotViewSchema>;

export const sceneDetailSchema = z.object({
  scene: sceneSchema,
  shots: z.array(shotViewSchema),
});
export type SceneDetail = z.infer<typeof sceneDetailSchema>;

export const sceneProgressSchema = z.object({
  approved: z.int().nonnegative(),
  total: z.int().nonnegative(),
});
export type SceneProgress = z.infer<typeof sceneProgressSchema>;

/** The list leaves out the scene text: it is long and only an open scene needs it. */
export const sceneListItemSchema = sceneSchema
  .omit({ sourceText: true })
  .extend({ progress: sceneProgressSchema });
export type SceneListItem = z.infer<typeof sceneListItemSchema>;

/** Newest first: by `createdAt`, then by `id`, both descending. */
export const sceneListSchema = z.object({
  scenes: z.array(sceneListItemSchema),
  /** Goes into the next request as it is; null on the last page. */
  nextCursor: z.string().nullable(),
  /** All archived scenes, whichever list was asked for. */
  archivedCount: z.int().nonnegative(),
});
export type SceneList = z.infer<typeof sceneListSchema>;

export const updateSceneSchema = z.strictObject(
  { archived: z.boolean("Вкажіть, чи сцена в архіві") },
  UNKNOWN_FIELDS,
);
export type UpdateScene = z.infer<typeof updateSceneSchema>;

/** Fields left out stay as they are. Limits are checked by the rules in ./validation. */
export const updateShotSchema = z
  .strictObject(
    {
      action: z.string("Опишіть дію в шоті").trim().min(1, "Опишіть дію в шоті"),
      line: z
        .strictObject(
          {
            speaker: z.string("Вкажіть, хто говорить").min(1, "Вкажіть, хто говорить"),
            text: z.string("Введіть текст репліки").trim().min(1, "Введіть текст репліки"),
          },
          UNKNOWN_FIELDS,
        )
        .pipe(shotLineSchema)
        .nullable(),
      duration: z.number("Вкажіть тривалість числом"),
      characters: z.array(z.string("Некоректний персонаж"), "Вкажіть список персонажів"),
    },
    UNKNOWN_FIELDS,
  )
  .partial()
  .refine((edit) => Object.values(edit).some((value) => value !== undefined), "Немає змін");
export type UpdateShot = z.infer<typeof updateShotSchema>;

/** `keeps_takes`: the pictures stay valid, but the shot has to be approved again. */
export type EditEffect = "none" | "keeps_takes" | "outdates_takes";

/**
 * What an edit does to the takes of a shot. Compares values, not the fields that were sent,
 * and ignores spaces around texts, so a form can pass its values as they are.
 */
export function editEffect(
  shot: Pick<ShotView, "action" | "line" | "duration" | "characters">,
  edit: UpdateShot,
): EditEffect {
  const { action = shot.action, line = shot.line, characters = shot.characters } = edit;

  const changesPicture =
    action.trim() !== shot.action.trim() ||
    !isSameLine(line, shot.line) ||
    !isSameList([...new Set(characters)], [...new Set(shot.characters)]);
  if (changesPicture) return "outdates_takes";

  const { duration = shot.duration } = edit;
  return duration === shot.duration ? "none" : "keeps_takes";
}

function isSameLine(a: ShotView["line"], b: ShotView["line"]): boolean {
  return a?.speaker === b?.speaker && a?.text.trim() === b?.text.trim();
}

/** The order counts: people are described in it. */
function isSameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

type Outfits = Pick<Shot, "outfits">;

/** The line of the image prompt about one person. */
export function describePerson(
  id: string,
  shot: Outfits,
  characters: readonly Character[],
): string {
  const name = characters.find((c) => c.id === id)?.name ?? id;

  return `${name}: ${describeLook(id, shot, characters)}`;
}

function describeLook(id: string, shot: Outfits, characters: readonly Character[]): string {
  const character = characters.find((c) => c.id === id);
  const outfit = shot.outfits[id] ?? character?.outfit;

  return `${character?.look ?? ""}; wearing ${outfit ?? ""}`;
}

/** False when a person had another look at the time; a new name alone does not count. */
function showsCurrentLooks({ prompt }: Take, shot: ShotView, characters: readonly Character[]) {
  return shot.characters.every((id) =>
    prompt.includes(`: ${describeLook(id, shot, characters)}\n`),
  );
}

/**
 * The takes that become outdated when the shot loses its approval, by hand or by a new
 * duration. An approved shot keeps its version when a character gets a new look; without
 * the approval the pictures with the old look would count as current.
 */
export function takesLostWithApproval(shot: ShotView, characters: readonly Character[]): Take[] {
  if (shot.approvedTakeId === null) return [];

  return shot.takes.filter(
    (take) => take.shotVersion === shot.version && !showsCurrentLooks(take, shot, characters),
  );
}

/** One line of the image prompt describes one person, so line breaks become spaces. */
const characterText = (missing: string, max: number) =>
  z
    .string(missing)
    .overwrite((text) => text.normalize("NFC").replace(/\s+/g, " ").trim())
    .min(1, missing)
    .max(max, `Не більше ${max} символів`);

const characterFields = {
  name: characterText("Введіть ім’я персонажа", 40).regex(
    new RegExp(`^${NAME_PATTERN}$`, "u"),
    "Ім’я починається з літери й може містити літери, цифри, пробіли, крапки, дефіси та апострофи",
  ),
  look: characterText("Опишіть зовнішність", 300),
  /** The default: a shot that already has the character keeps its own outfit. */
  outfit: characterText("Опишіть одяг", 300),
};

export const createCharacterSchema = z.strictObject(characterFields, UNKNOWN_FIELDS);
export type CreateCharacter = z.infer<typeof createCharacterSchema>;

/** Fields left out stay as they are. */
export const updateCharacterSchema = z
  .strictObject(characterFields, UNKNOWN_FIELDS)
  .partial()
  .refine((edit) => Object.values(edit).some((value) => value !== undefined), "Немає змін");
export type UpdateCharacter = z.infer<typeof updateCharacterSchema>;

const MODEL_TEXT_MAX = 100;
const MODEL_TEXT_TOO_LONG = `Не більше ${MODEL_TEXT_MAX} символів`;

export const modelSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  /** As Google knows it. */
  name: z.string().min(1),
  createdAt: z.iso.datetime(),
});
export type Model = z.infer<typeof modelSchema>;

const modelFields = {
  title: z
    .string("Введіть назву для списку")
    .trim()
    .min(1, "Введіть назву для списку")
    .max(MODEL_TEXT_MAX, MODEL_TEXT_TOO_LONG),
  name: z
    .string("Вкажіть модель Gemini")
    // Google also shows names as "models/…", which is the same model.
    .overwrite((name) => name.trim().replace(/^models\//i, ""))
    .min(1, "Вкажіть модель Gemini")
    .max(MODEL_TEXT_MAX, MODEL_TEXT_TOO_LONG),
};

export const createModelSchema = z.strictObject(modelFields, UNKNOWN_FIELDS);
export type CreateModel = z.infer<typeof createModelSchema>;

/** Fields left out stay as they are. */
export const updateModelSchema = z
  .strictObject(modelFields, UNKNOWN_FIELDS)
  .partial()
  .refine((edit) => Object.values(edit).some((value) => value !== undefined), "Немає змін");
export type UpdateModel = z.infer<typeof updateModelSchema>;

export const approveTakeSchema = z.strictObject(
  { takeId: z.string("Виберіть дубль").min(1, "Виберіть дубль") },
  UNKNOWN_FIELDS,
);
export type ApproveTake = z.infer<typeof approveTakeSchema>;

const approvalPairSchema = z.strictObject(
  {
    shotId: z.string("Вкажіть шот").min(1, "Вкажіть шот"),
    takeId: z.string("Виберіть дубль").min(1, "Виберіть дубль"),
  },
  UNKNOWN_FIELDS,
);
export type ApprovalPair = z.infer<typeof approvalPairSchema>;

/** The takes that the page shows. Also undoes an earlier answer: send its `approved` back. */
export const approvalListSchema = z.strictObject(
  { approvals: z.array(approvalPairSchema, "Вкажіть список дублів") },
  UNKNOWN_FIELDS,
);
export type ApprovalList = z.infer<typeof approvalListSchema>;

export const approvalSkipReasonSchema = z.enum([
  "shot_not_found",
  "take_not_found",
  "unfinished",
  "stale",
  "already_approved",
  "has_issues",
  "active_take",
  "last_take_failed",
]);
export type ApprovalSkipReason = z.infer<typeof approvalSkipReasonSchema>;

export const approveAllResultSchema = z.object({
  approved: z.array(approvalPairSchema),
  skipped: z.array(approvalPairSchema.extend({ reason: approvalSkipReasonSchema })),
});
export type ApproveAllResult = z.infer<typeof approveAllResultSchema>;

/** Shots that lost their approval. */
export const undoApprovalsResultSchema = z.object({ shotIds: z.array(z.string()) });
export type UndoApprovalsResult = z.infer<typeof undoApprovalsResultSchema>;

export type StartRefusal = "has_issues" | "active_take";

/** Why a new take of the shot cannot be started now; null when it can. */
export function startRefusal(shot: ShotView): StartRefusal | null {
  if (shot.issues.length > 0) return "has_issues";
  if (shot.takes.some((take) => take.status === "queued" || take.status === "generating")) {
    return "active_take";
  }

  return null;
}

export type TakeRefusal = "take_not_found" | "stale" | "unfinished";

/** Why this take cannot be approved, also by hand; null when it can. */
export function takeRefusal(shot: ShotView, takeId: string): TakeRefusal | null {
  const take = shot.takes.find((t) => t.id === takeId);
  if (!take) return "take_not_found";
  if (take.shotVersion !== shot.version) return "stale";
  if (take.status !== "done") return "unfinished";

  return null;
}

/**
 * Why "approve all" leaves the shot out; null when it approves the take. Stricter than an
 * approval by hand: it takes no shot where another picture is on its way or was not made.
 */
export function approveAllRefusal(shot: ShotView, takeId: string): ApprovalSkipReason | null {
  if (shot.approvedTakeId !== null) return "already_approved";

  const refusal = startRefusal(shot);
  if (refusal) return refusal;
  if (shot.takes.at(-1)?.status === "error") return "last_take_failed";

  return takeRefusal(shot, takeId);
}

/** The only place that decides which shots "run all" takes. */
export function isIncludedInRunAll(shot: ShotView): boolean {
  const hasCurrentImage = shot.takes.some(
    (take) => take.status === "done" && take.shotVersion === shot.version,
  );

  // The user asked for another take and did not get it.
  const lacksRequestedTake =
    shot.approvedTakeId === null && shot.takes.at(-1)?.status === "error";

  return startRefusal(shot) === null && (!hasCurrentImage || lacksRequestedTake);
}

/** Our own image of a finished take. Use it instead of `imageUrl`, which may expire. */
export const takeImagePath = (takeId: string) => `/api/takes/${encodeURIComponent(takeId)}/image`;

/** Shots that got a new take; empty when there is nothing to run. */
export const runAllResultSchema = z.object({ shotIds: z.array(z.string()) });
export type RunAllResult = z.infer<typeof runAllResultSchema>;

export const queueItemSchema = z.object({
  takeId: z.string().min(1),
  shotId: z.string().min(1),
  shotN: z.int().positive(),
  sceneId: z.string().min(1),
  sceneTitle: z.string(),
  status: takeSchema.shape.status.extract(["queued", "generating"]),
  startedAt: z.iso.datetime().nullable(),
});
export type QueueItem = z.infer<typeof queueItemSchema>;

/** Running takes first, then waiting ones in the order they will start. */
export const queueSchema = z.object({ items: z.array(queueItemSchema) });
export type Queue = z.infer<typeof queueSchema>;

/** Null puts the take first among the waiting ones. */
export const moveTakeSchema = z.strictObject(
  { afterTakeId: z.string("Вкажіть місце в черзі").min(1, "Вкажіть місце в черзі").nullable() },
  UNKNOWN_FIELDS,
);
export type MoveTake = z.infer<typeof moveTakeSchema>;

/** `type` is the SSE event name, `data` is its JSON payload. */
export const serverEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("scene.updated"),
    data: z.object({
      sceneId: z.string(),
      scene: sceneSchema,
      progress: sceneProgressSchema,
      archivedCount: z.int().nonnegative(),
    }),
  }),
  z.object({
    type: z.literal("shot.updated"),
    data: z.object({ sceneId: z.string(), shot: shotViewSchema, progress: sceneProgressSchema }),
  }),
  z.object({ type: z.literal("queue.updated"), data: queueSchema }),
  z.object({
    type: z.literal("characters.updated"),
    data: z.object({ characters: z.array(characterSchema) }),
  }),
  z.object({
    type: z.literal("scene.deleted"),
    data: z.object({ sceneId: z.string(), archivedCount: z.int().nonnegative() }),
  }),
]);
export type ServerEvent = z.infer<typeof serverEventSchema>;

/** The only error format for all routes. `message` is safe to show to the user. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum([
      "validation_error",
      "not_found",
      "conflict",
      "bad_request",
      "model_not_checked",
      "internal_error",
    ]),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
