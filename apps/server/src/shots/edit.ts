import {
  type Character,
  checkShot,
  editEffect,
  type Shot,
  type UpdateShot,
  type ValidationIssue,
} from "@storyboard/shared";
import type { Db } from "../db/open.ts";
import { buildImagePrompt } from "../generation/prompt.ts";
import { listCharacters } from "../repositories/characters.ts";
import { getSettings } from "../repositories/settings.ts";
import { saveShotEdit, saveUnseenEdit } from "../repositories/shots.ts";
import { refreshQueuedTake } from "../repositories/takes.ts";
import { withdrawApproval } from "./approval.ts";
import { readShot } from "./views.ts";

export type EditResult =
  | { status: "saved" }
  | { status: "unchanged" }
  | { status: "not_found" }
  | { status: "invalid"; fields: Record<string, string> };

export function editShot(db: Db, shotId: string, edit: UpdateShot): EditResult {
  const shot = readShot(db, shotId);
  if (!shot) return { status: "not_found" };

  const characters = listCharacters(db);
  const edited = applyEdit(shot, edit, characters);

  const issues = checkShot(
    edited,
    getSettings(db),
    characters.map((c) => c.id),
  );
  if (issues.length > 0) return { status: "invalid", fields: issuesByField(edited, issues) };

  const effect = editEffect(shot, edit);
  // Accepting a line as it is changes no value, but clears its issues.
  const clearsIssues = edited.breakdownIssues.length < shot.breakdownIssues.length;
  if (effect === "none" && !clearsIssues) return { status: "unchanged" };

  if (effect === "outdates_takes") save(db, edited, characters);
  else saveKeepingTakes(db, edited, effect === "keeps_takes");
  return { status: "saved" };
}

function applyEdit(shot: Shot, edit: UpdateShot, characters: readonly Character[]): Shot {
  const characterIds = edit.characters ? [...new Set(edit.characters)] : shot.characters;

  return {
    ...shot,
    ...edit,
    characters: characterIds,
    outfits: edit.characters ? dress(characterIds, shot.outfits, characters) : shot.outfits,
    // Stored issues are about the line, so another edit does not fix them.
    breakdownIssues: edit.line === undefined ? shot.breakdownIssues : [],
  };
}

/** A take that has not started yet follows the edit; it keeps its place in the queue. */
function save(db: Db, edited: Shot, characters: readonly Character[]): void {
  db.transaction(() => {
    saveShotEdit(db, edited);
    refreshQueuedTake(db, edited.id, buildImagePrompt(edited, characters));
  })();
}

/** The approval was given to a shot of the old duration, so it has to be given again. */
function saveKeepingTakes(db: Db, edited: Shot, isDurationNew: boolean): void {
  db.transaction(() => {
    saveUnseenEdit(db, edited);
    if (isDurationNew) withdrawApproval(db, edited.id);
  })();
}

function dress(
  characterIds: readonly string[],
  current: Shot["outfits"],
  characters: readonly Character[],
): Shot["outfits"] {
  const outfits: Shot["outfits"] = {};

  for (const id of characterIds) {
    const outfit = current[id] ?? characters.find((c) => c.id === id)?.outfit;
    if (outfit !== undefined) outfits[id] = outfit;
  }

  return outfits;
}

function issuesByField(shot: Shot, issues: readonly ValidationIssue[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of issues) fields[fieldOf(shot, issue)] ??= issue.message;

  return fields;
}

function fieldOf(shot: Shot, { code, actual }: ValidationIssue): keyof UpdateShot {
  if (code === "duration_out_of_range") return "duration";
  if (code === "unknown_character" && shot.characters.some((id) => id === actual)) {
    return "characters";
  }

  return "line";
}
