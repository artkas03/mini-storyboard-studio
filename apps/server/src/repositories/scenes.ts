import { randomUUID } from "node:crypto";
import {
  type BreakdownErrorCode,
  type BreakdownModel,
  type Scene,
  sceneSchema,
} from "@storyboard/shared";
import type { UsableAnswer } from "../breakdown/run.ts";
import type { Db } from "../db/open.ts";
import { insertShots } from "./shots.ts";

export interface BreakdownError {
  code: BreakdownErrorCode;
  message: string;
}

interface SceneRow {
  id: string;
  title: string;
  source_text: string;
  breakdown_status: string;
  breakdown_error: string | null;
  breakdown_error_code: string | null;
  breakdown_started_at: string | null;
  breakdown_issues: string;
  breakdown_model: string | null;
  created_at: string;
  archived_at: string | null;
}

export function getScene(db: Db, id: string): Scene | null {
  const row = db.prepare("SELECT * FROM scenes WHERE id = ?").get(id) as SceneRow | undefined;

  return row ? toScene(row) : null;
}

function toScene(row: SceneRow): Scene {
  return sceneSchema.parse({
    id: row.id,
    title: row.title,
    sourceText: row.source_text,
    breakdownStatus: row.breakdown_status,
    breakdownError: row.breakdown_error,
    breakdownErrorCode: row.breakdown_error_code,
    breakdownStartedAt: row.breakdown_started_at,
    breakdownIssues: JSON.parse(row.breakdown_issues),
    breakdownModel: row.breakdown_model === null ? null : JSON.parse(row.breakdown_model),
    createdAt: row.created_at,
    archivedAt: row.archived_at,
  });
}

export function createScene(db: Db, sourceText: string): string {
  const id = randomUUID();
  const title = (sourceText.trim().split("\n", 1)[0] ?? "").trim().slice(0, 80);

  db.prepare("INSERT INTO scenes (id, title, source_text, created_at) VALUES (?, ?, ?, ?)").run(
    id,
    title,
    sourceText,
    new Date().toISOString(),
  );

  return id;
}

/** Atomic, so two simultaneous requests cannot both start a breakdown. */
export function startBreakdown(db: Db, id: string): boolean {
  const { changes } = db
    .prepare(
      `UPDATE scenes
       SET breakdown_status = 'processing', breakdown_error = NULL, breakdown_error_code = NULL,
           breakdown_started_at = ?
       WHERE id = ? AND breakdown_status IN ('draft', 'failed')`,
    )
    .run(new Date().toISOString(), id);

  return changes === 1;
}

/** Does nothing if the scene was deleted while the LLM was answering. */
export function completeBreakdown(
  db: Db,
  id: string,
  answer: UsableAnswer,
  model: BreakdownModel,
  warning: BreakdownError | null,
): void {
  const issues = [...answer.sceneIssues, ...answer.sceneWarnings];

  db.transaction(() => {
    const { changes } = db
      .prepare(
        `UPDATE scenes
         SET breakdown_status = 'ready', breakdown_error = ?, breakdown_error_code = ?,
             breakdown_issues = ?, breakdown_model = ?
         WHERE id = ? AND breakdown_status = 'processing'`,
      )
      .run(
        warning?.message ?? null,
        warning?.code ?? null,
        JSON.stringify(issues),
        JSON.stringify(model),
        id,
      );

    if (changes === 1) insertShots(db, id, answer.shots);
  })();
}

export function failBreakdown(db: Db, id: string, { code, message }: BreakdownError): void {
  db.prepare(
    `UPDATE scenes
     SET breakdown_status = 'failed', breakdown_error = ?, breakdown_error_code = ?
     WHERE id = ? AND breakdown_status = 'processing'`,
  ).run(message, code, id);
}

export function failInterruptedBreakdowns(db: Db, { code, message }: BreakdownError): void {
  db.prepare(
    `UPDATE scenes
     SET breakdown_status = 'failed', breakdown_error = ?, breakdown_error_code = ?
     WHERE breakdown_status = 'processing'`,
  ).run(message, code);
}

export interface ScenePosition {
  createdAt: string;
  id: string;
}

export interface ScenePage {
  archived: boolean;
  after: ScenePosition | null;
  limit: number;
}

/** Newest first. The id orders scenes created at the same time. */
export function listScenes(db: Db, { archived, after, limit }: ScenePage): Scene[] {
  const rows = db
    .prepare(
      `SELECT * FROM scenes
       WHERE (archived_at IS NOT NULL) = @archived
         ${after ? "AND (created_at, id) < (@createdAt, @id)" : ""}
       ORDER BY created_at DESC, id DESC LIMIT @limit`,
    )
    .all({ ...after, archived: Number(archived), limit }) as SceneRow[];

  return rows.map(toScene);
}

export function countArchivedScenes(db: Db): number {
  return db
    .prepare("SELECT COUNT(*) FROM scenes WHERE archived_at IS NOT NULL")
    .pluck()
    .get() as number;
}

/** Returns false when nothing changed. */
export function setArchived(db: Db, id: string, archived: boolean): boolean {
  const { changes } = db
    .prepare("UPDATE scenes SET archived_at = ? WHERE id = ? AND (archived_at IS NOT NULL) <> ?")
    .run(archived ? new Date().toISOString() : null, id, Number(archived));

  return changes === 1;
}

/** Its shots and takes go with it. Returns false when there is no such scene. */
export function deleteScene(db: Db, id: string): boolean {
  return db.prepare("DELETE FROM scenes WHERE id = ?").run(id).changes === 1;
}
