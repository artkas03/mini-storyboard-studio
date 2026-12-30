import { randomUUID } from "node:crypto";
import {
  isIncludedInRunAll,
  type ShotView,
  type StartRefusal,
  startRefusal,
} from "@storyboard/shared";
import type { Db } from "../db/open.ts";
import { listCharacters } from "../repositories/characters.ts";
import { insertTake } from "../repositories/takes.ts";
import { readShotView, readShotViews } from "../shots/views.ts";
import { buildImagePrompt } from "./prompt.ts";

/** Returns null when a take is queued. */
export function queueShot(db: Db, shotId: string): StartRefusal | "not_found" | null {
  const shot = readShotView(db, shotId);
  if (!shot) return "not_found";

  const refusal = startRefusal(shot);
  if (refusal) return refusal;

  addTakes(db, [shot]);
  return null;
}

/** Returns the ids of the shots that got a new take. */
export function queueScene(db: Db, sceneId: string): string[] {
  const shots = readShotViews(db, sceneId).filter(isIncludedInRunAll);

  addTakes(db, shots);
  return shots.map((shot) => shot.id);
}

function addTakes(db: Db, shots: readonly ShotView[]): void {
  const characters = listCharacters(db);

  db.transaction(() => {
    for (const shot of shots) {
      insertTake(db, {
        shotId: shot.id,
        shotVersion: shot.version,
        prompt: buildImagePrompt(shot, characters),
        seed: randomUUID(),
      });
    }
  })();
}
