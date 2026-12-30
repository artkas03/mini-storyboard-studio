import { type Model, modelSchema } from "@storyboard/shared";
import { z } from "zod";
import type { Db } from "../db/open.ts";
import { getSettings } from "./settings.ts";

export function listModels(db: Db): Model[] {
  const rows = db
    .prepare("SELECT id, title, name, created_at AS createdAt FROM models ORDER BY rowid")
    .all();
  return z.array(modelSchema).parse(rows);
}

export function modelExists(db: Db, id: string): boolean {
  return db.prepare("SELECT 1 FROM models WHERE id = ?").get(id) !== undefined;
}

export function findModel(db: Db, id: string): Model | null {
  const row = db
    .prepare("SELECT id, title, name, created_at AS createdAt FROM models WHERE id = ?")
    .get(id);
  return row === undefined ? null : modelSchema.parse(row);
}

/** Ignores case, like the unique index behind it. */
export function isModelNameTaken(db: Db, name: string, exceptId = ""): boolean {
  const row = db.prepare("SELECT 1 FROM models WHERE name = ? AND id <> ?").get(name, exceptId);
  return row !== undefined;
}

export function insertModel(db: Db, model: Model): void {
  db.prepare(
    "INSERT INTO models (id, title, name, created_at) VALUES (@id, @title, @name, @createdAt)",
  ).run(model);
}

export function saveModel(db: Db, { id, title, name }: Model): void {
  db.prepare("UPDATE models SET title = ?, name = ? WHERE id = ?").run(title, name, id);
}

/** Returns false when there is no such model. */
export function deleteModel(db: Db, id: string): boolean {
  return db.prepare("DELETE FROM models WHERE id = ?").run(id).changes === 1;
}

export function getBreakdownModels(db: Db): { main: Model; reserve: Model | null } {
  const { llmModelId, reserveLlmModelId } = getSettings(db);

  const main = findModel(db, llmModelId);
  // Should not happen: a model cannot be deleted while the settings point to it.
  if (!main) throw new Error(`The selected model ${llmModelId} is not saved`);

  return { main, reserve: reserveLlmModelId === null ? null : findModel(db, reserveLlmModelId) };
}
