import { randomUUID } from "node:crypto";
import type { CreateModel, Model, UpdateModel } from "@storyboard/shared";
import type { CheckModel } from "../breakdown/checkModel.ts";
import { LlmError } from "../breakdown/llm.ts";
import type { Db } from "../db/open.ts";
import { findModel, insertModel, isModelNameTaken, saveModel } from "../repositories/models.ts";

export type NameRefusal =
  | { status: "name_taken" }
  /** The provider does not know the name, or the model cannot do the work. */
  | { status: "unusable"; error: LlmError }
  /** Nothing is known about the name, so the user may try again. */
  | { status: "not_checked"; error: LlmError };

type Saved = { status: "saved"; model: Model };

export async function addModel(
  db: Db,
  checkModel: CheckModel,
  { title, name }: CreateModel,
  signal: AbortSignal,
): Promise<Saved | NameRefusal> {
  if (isModelNameTaken(db, name)) return { status: "name_taken" };

  const refusal = await askProvider(checkModel, name, signal);
  if (refusal) return refusal;

  // Another request may have saved the same name during the check. Nothing may be awaited
  // between this lookup and the write.
  if (isModelNameTaken(db, name)) return { status: "name_taken" };

  const model = { id: randomUUID(), title, name, createdAt: new Date().toISOString() };
  insertModel(db, model);
  return { status: "saved", model };
}

export async function updateModel(
  db: Db,
  checkModel: CheckModel,
  id: string,
  edit: UpdateModel,
  signal: AbortSignal,
): Promise<Saved | NameRefusal | { status: "not_found" }> {
  const before = findModel(db, id);
  if (!before) return { status: "not_found" };

  // Another case is a new name here: this is how a wrongly typed one is repaired.
  if (edit.name !== undefined && edit.name !== before.name) {
    if (isModelNameTaken(db, edit.name, id)) return { status: "name_taken" };

    const refusal = await askProvider(checkModel, edit.name, signal);
    if (refusal) return refusal;
  }

  // Read again: during the check the model may have been edited or deleted, and its new name
  // taken. Nothing may be awaited from here to the write.
  const current = findModel(db, id);
  if (!current) return { status: "not_found" };

  const model = {
    ...current,
    title: edit.title ?? current.title,
    name: edit.name ?? current.name,
  };
  if (isModelNameTaken(db, model.name, id)) return { status: "name_taken" };

  if (model.title !== current.title || model.name !== current.name) saveModel(db, model);
  return { status: "saved", model };
}

/** Returns null when the provider knows the model and it can do the work. */
async function askProvider(
  checkModel: CheckModel,
  name: string,
  signal: AbortSignal,
): Promise<NameRefusal | null> {
  try {
    await checkModel(name, signal);
    return null;
  } catch (error) {
    if (!(error instanceof LlmError)) throw error;
    return { status: error.code === "model_not_found" ? "unusable" : "not_checked", error };
  }
}
