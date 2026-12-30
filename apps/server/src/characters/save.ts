import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  type Character,
  type CreateCharacter,
  toNameKey,
  type UpdateCharacter,
} from "@storyboard/shared";
import type { Db } from "../db/open.ts";
import { insertCharacter, listCharacters, saveCharacter } from "../repositories/characters.ts";
import { applyToShots } from "./shots.ts";

/** Returns null when the name is taken. */
export function createCharacter(db: Db, input: CreateCharacter): Character | null {
  const character = { id: randomUUID(), ...input };
  if (isNameTaken(listCharacters(db), character)) return null;

  insertCharacter(db, character);
  return character;
}

export type UpdateResult =
  | { status: "saved"; character: Character; changedShotIds: string[] }
  | { status: "unchanged"; character: Character }
  | { status: "not_found" }
  | { status: "name_taken" };

export function updateCharacter(db: Db, id: string, edit: UpdateCharacter): UpdateResult {
  const characters = listCharacters(db);
  const current = characters.find((c) => c.id === id);
  if (!current) return { status: "not_found" };

  const character = { ...current, ...edit };
  if (isNameTaken(characters, character)) return { status: "name_taken" };
  if (isDeepStrictEqual(character, current)) return { status: "unchanged", character };

  const changedShotIds = db.transaction(() => {
    saveCharacter(db, character);
    return applyToShots(db, current, character);
  })();

  return { status: "saved", character, changedShotIds };
}

/** Checked here because SQLite ignores case only in Latin letters. */
function isNameTaken(characters: readonly Character[], { id, name }: Character): boolean {
  return characters.some((c) => c.id !== id && toNameKey(c.name) === toNameKey(name));
}
