import {
  type ApiError,
  apiErrorSchema,
  type ApprovalPair,
  type ApproveAllResult,
  approveAllResultSchema,
  type Character,
  type CreateCharacter,
  type CreateModel,
  characterSchema,
  type Health,
  healthSchema,
  type Model,
  type MoveTake,
  modelSchema,
  type Queue,
  queueSchema,
  type RunAllResult,
  runAllResultSchema,
  type SceneDetail,
  type SceneList,
  type Settings,
  sceneDetailSchema,
  sceneListSchema,
  sceneSchema,
  settingsSchema,
  type ShotView,
  shotViewSchema,
  type UpdateCharacter,
  type UpdateModel,
  type UpdateShot,
  undoApprovalsResultSchema,
} from "@storyboard/shared";
import { type ZodType, z } from "zod";
import { TEXTS } from "./texts.ts";

/** The server answered with an error; `message` can be shown to the user. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields: NonNullable<ApiError["error"]["fields"]> = {},
  ) {
    super(message);
  }
}

/** The server reported success, but its data breaks the contract. Asking again will not help. */
class UnexpectedAnswerError extends Error {}

async function request<T>(schema: ZodType<T>, url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  // Not response.json(): a connection lost here must stay a network error, not become bad JSON.
  const body = parseJson(await response.text());

  if (!response.ok) throw toRequestError(response.status, body);

  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;

  console.error(`Unexpected answer from ${url}`, parsed.error);
  throw new UnexpectedAnswerError(`Unexpected answer from ${url}`);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toRequestError(status: number, body: unknown): ApiRequestError {
  const parsed = apiErrorSchema.safeParse(body);
  if (!parsed.success) return new ApiRequestError(status, TEXTS.errors.serverDown);

  const { message, fields = {} } = parsed.data.error;
  return new ApiRequestError(status, Object.values(fields)[0] ?? message, fields);
}

const withBody = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const sceneUrl = (id: string) => `/api/scenes/${encodeURIComponent(id)}`;
const shotUrl = (id: string) => `/api/shots/${encodeURIComponent(id)}`;

export function fetchHealth(signal: AbortSignal): Promise<Health> {
  return request(healthSchema, "/api/health", { signal });
}

export function fetchCharacters(signal: AbortSignal): Promise<Character[]> {
  return request(z.array(characterSchema), "/api/characters", { signal });
}

export function createCharacter(fields: CreateCharacter): Promise<Character> {
  return request(characterSchema, "/api/characters", withBody("POST", fields));
}

export function updateCharacter(id: string, fields: UpdateCharacter): Promise<Character> {
  const url = `/api/characters/${encodeURIComponent(id)}`;
  return request(characterSchema, url, withBody("PATCH", fields));
}

export function fetchSettings(signal: AbortSignal): Promise<Settings> {
  return request(settingsSchema, "/api/settings", { signal });
}

export function saveSettings(settings: Settings): Promise<Settings> {
  return request(settingsSchema, "/api/settings", withBody("PUT", settings));
}

export function fetchModels(signal: AbortSignal): Promise<Model[]> {
  return request(z.array(modelSchema), "/api/models", { signal });
}

/** Asks Google about the model, so it may take up to 10 seconds. */
export function createModel(fields: CreateModel): Promise<Model> {
  return request(modelSchema, "/api/models", withBody("POST", fields));
}

/** Asks Google too when the name is among the fields. */
export function updateModel(id: string, edit: UpdateModel): Promise<Model> {
  return request(modelSchema, modelUrl(id), withBody("PATCH", edit));
}

const modelUrl = (id: string) => `/api/models/${encodeURIComponent(id)}`;

export async function deleteModel(id: string): Promise<void> {
  await request(z.null(), modelUrl(id), { method: "DELETE" });
}

export function fetchQueue(signal: AbortSignal): Promise<Queue> {
  return request(queueSchema, "/api/queue", { signal });
}

export function moveTake(takeId: string, move: MoveTake): Promise<Queue> {
  const url = `/api/takes/${encodeURIComponent(takeId)}/move`;
  return request(queueSchema, url, withBody("POST", move));
}

export function fetchScene(id: string, signal: AbortSignal): Promise<SceneDetail> {
  return request(sceneDetailSchema, sceneUrl(id), { signal });
}

export function fetchSceneList(
  { archived, cursor }: { archived: boolean; cursor: string | null },
  signal?: AbortSignal,
): Promise<SceneList> {
  const after = cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`;
  return request(sceneListSchema, `/api/scenes?archived=${archived}${after}`, { signal });
}

export async function setArchived(id: string, archived: boolean): Promise<void> {
  await request(sceneSchema, sceneUrl(id), withBody("PATCH", { archived }));
}

export async function deleteScene(id: string): Promise<void> {
  await request(z.null(), sceneUrl(id), { method: "DELETE" });
}

export function createScene(sourceText: string): Promise<SceneDetail> {
  return request(sceneDetailSchema, "/api/scenes", withBody("POST", { sourceText }));
}

export function retryBreakdown(id: string): Promise<SceneDetail> {
  return request(sceneDetailSchema, `${sceneUrl(id)}/breakdown`, { method: "POST" });
}

export function generateAll(sceneId: string): Promise<RunAllResult> {
  return request(runAllResultSchema, `${sceneUrl(sceneId)}/takes`, { method: "POST" });
}

export function generateTake(shotId: string): Promise<ShotView> {
  return request(shotViewSchema, `${shotUrl(shotId)}/takes`, { method: "POST" });
}

export function approveTake(shotId: string, takeId: string): Promise<ShotView> {
  return request(shotViewSchema, `${shotUrl(shotId)}/approval`, withBody("PUT", { takeId }));
}

export function removeApproval(shotId: string): Promise<ShotView> {
  return request(shotViewSchema, `${shotUrl(shotId)}/approval`, { method: "DELETE" });
}

export function approveAll(sceneId: string, approvals: ApprovalPair[]): Promise<ApproveAllResult> {
  const url = `${sceneUrl(sceneId)}/approvals`;
  return request(approveAllResultSchema, url, withBody("POST", { approvals }));
}

/** Takes the `approved` of the answer above. */
export async function undoApprovals(sceneId: string, approvals: ApprovalPair[]): Promise<void> {
  const url = `${sceneUrl(sceneId)}/approvals/undo`;
  await request(undoApprovalsResultSchema, url, withBody("POST", { approvals }));
}

export function updateShot(shotId: string, edit: UpdateShot): Promise<ShotView> {
  return request(shotViewSchema, shotUrl(shotId), withBody("PATCH", edit));
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof UnexpectedAnswerError) return TEXTS.errors.unexpectedAnswer;

  return TEXTS.errors.noConnection;
}

/** Messages about the fields of a form. The server names nested ones as "line.text". */
export function fieldErrors<Name extends string>(
  error: unknown,
  names: readonly Name[],
): Partial<Record<Name, string>> {
  const sent = error instanceof ApiRequestError ? Object.entries(error.fields) : [];
  const errors: Partial<Record<Name, string>> = {};

  for (const [field, message] of sent) {
    const name = names.find((known) => known === field.split(".", 1)[0]);
    if (name) errors[name] ??= message;
  }

  return errors;
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404;
}

/** Whether the same request may succeed later: the network or the server is down. */
export function isTemporary(error: unknown): boolean {
  if (error instanceof UnexpectedAnswerError) return false;

  return !(error instanceof ApiRequestError) || error.status >= 500;
}
