import type { FastifyBaseLogger } from "fastify";
import type { BreakdownService } from "../breakdown/service.ts";
import type { Db } from "../db/open.ts";
import type { Changes } from "../events/changes.ts";
import type { GenerationQueue } from "../generation/queue.ts";
import type { ImageStore } from "../images/store.ts";
import { deleteScene } from "../repositories/scenes.ts";
import { listTakeIds } from "../repositories/takes.ts";

export interface SceneRemovalDeps {
  db: Db;
  breakdown: BreakdownService;
  queue: GenerationQueue;
  images: ImageStore;
  changes: Changes;
  log: Pick<FastifyBaseLogger, "warn">;
}

/** Returns false when there is no such scene. */
export async function removeScene(
  { db, breakdown, queue, images, changes, log }: SceneRemovalDeps,
  sceneId: string,
): Promise<boolean> {
  const takeIds = listTakeIds(db, sceneId);
  // The row goes first: if this fails, the scene and its work go on as before.
  if (!deleteScene(db, sceneId)) return false;

  breakdown.cancel(sceneId);
  queue.sceneDeleted(sceneId);
  changes.sceneDeleted(sceneId);

  // After the work is cancelled, otherwise a running download could still add a file.
  await Promise.all(
    takeIds.map((takeId) =>
      images.remove(takeId).catch((error: unknown) => {
        log.warn({ takeId, err: error }, "The image of a deleted take was not removed");
      }),
    ),
  );

  return true;
}
