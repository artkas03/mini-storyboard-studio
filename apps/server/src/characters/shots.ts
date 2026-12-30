import type { Character } from "@storyboard/shared";
import type { Db } from "../db/open.ts";
import { buildImagePrompt } from "../generation/prompt.ts";
import { listCharacters } from "../repositories/characters.ts";
import { outdateUnapprovedShots } from "../repositories/shots.ts";
import { listWaitingShotIds, refreshQueuedTake } from "../repositories/takes.ts";
import { readShot } from "../shots/views.ts";

/**
 * Brings a saved change of a character to the shots that exist; call it in the same
 * transaction. Returns the ids of the changed shots.
 *
 * A new outfit is only a default, so stored shots keep theirs. A new name does not change
 * what a picture shows. A new look outdates pictures, except in approved shots: an approval
 * that is taken away cannot be given back to the same picture.
 */
export function applyToShots(db: Db, before: Character, after: Character): string[] {
  const isNewLook = after.look !== before.look;
  if (!isNewLook && after.name === before.name) return [];

  const outdated = isNewLook ? outdateUnapprovedShots(db, after.id) : [];
  const waiting = refreshWaitingTakes(db, after.id);

  return [...new Set([...outdated, ...waiting])];
}

function refreshWaitingTakes(db: Db, characterId: string): string[] {
  const shotIds = listWaitingShotIds(db, characterId);

  const characters = listCharacters(db);
  for (const shotId of shotIds) {
    const shot = readShot(db, shotId);
    if (shot) refreshQueuedTake(db, shotId, buildImagePrompt(shot, characters));
  }

  return shotIds;
}
