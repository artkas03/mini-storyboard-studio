import { type Character, characterSchema } from "@storyboard/shared";
import { z } from "zod";
import type { Db } from "../db/open.ts";

export function listCharacters(db: Db): Character[] {
  const rows = db.prepare("SELECT id, name, look, outfit FROM characters ORDER BY rowid").all();
  return z.array(characterSchema).parse(rows);
}

export function insertCharacter(db: Db, character: Character): void {
  db.prepare(
    "INSERT INTO characters (id, name, look, outfit) VALUES (@id, @name, @look, @outfit)",
  ).run(character);
}

export function saveCharacter(db: Db, character: Character): void {
  db.prepare(
    "UPDATE characters SET name = @name, look = @look, outfit = @outfit WHERE id = @id",
  ).run(character);
}
