import type { Character } from "@storyboard/shared";
import type { Db } from "../db/open.ts";
import { buildImagePrompt } from "../generation/prompt.ts";
import { listCharacters } from "../repositories/characters.ts";
import { outdateUnapprovedShots } from "../repositories/shots.ts";
import { listWaitingShotIds, refreshQueuedTake } from "../repositories/takes.ts";
import { readShot } from "../shots/views.ts";

/**
 * Stored shots keep their outfits: a new one is only a default. Approved shots keep their pictures
 * after a new look: an approval that is taken away cannot be given back to the same picture.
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
