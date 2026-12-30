import type { Shot } from "@storyboard/shared";
import type { Db } from "../db/open.ts";
import { listCharacters } from "../repositories/characters.ts";
import { refreshQueuedTake, requeueInterruptedTakes } from "../repositories/takes.ts";
import { readShot } from "../shots/views.ts";
import { buildImagePrompt } from "./prompt.ts";

/** A shot edited during the interrupted generation gets its new prompt, not a stale image. */
export function requeueInterrupted(db: Db): void {
  db.transaction(() => {
    const outdatedShotIds = requeueInterruptedTakes(db);

    const characters = listCharacters(db);
    const shots = outdatedShotIds.map((id) => readShot(db, id)).filter((s): s is Shot => s !== null);
    for (const shot of shots) refreshQueuedTake(db, shot.id, buildImagePrompt(shot, characters));
  })();
}
