import type { Db } from "../db/open.ts";
import { listCharacters } from "../repositories/characters.ts";
import { countArchivedScenes, getScene } from "../repositories/scenes.ts";
import { getProgress } from "../repositories/shots.ts";
import { listQueue } from "../repositories/takes.ts";
import { readShotView } from "../shots/views.ts";
import type { EventBus } from "./bus.ts";

/** Call after the database write: every event carries the whole object as it is stored now. */
export class Changes {
  constructor(
    private readonly db: Db,
    private readonly bus: EventBus,
  ) {}

  sceneUpdated(sceneId: string): void {
    const scene = getScene(this.db, sceneId);
    if (!scene) return;

    const progress = getProgress(this.db, sceneId);
    const archivedCount = countArchivedScenes(this.db);
    this.bus.publish({
      type: "scene.updated",
      data: { sceneId, scene, progress, archivedCount },
    });
  }

  sceneDeleted(sceneId: string): void {
    const archivedCount = countArchivedScenes(this.db);
    this.bus.publish({ type: "scene.deleted", data: { sceneId, archivedCount } });
  }

  shotUpdated(shotId: string): void {
    const shot = readShotView(this.db, shotId);
    if (!shot) return;

    const { sceneId } = shot;
    const progress = getProgress(this.db, sceneId);
    this.bus.publish({ type: "shot.updated", data: { sceneId, shot, progress } });
  }

  charactersUpdated(): void {
    this.bus.publish({
      type: "characters.updated",
      data: { characters: listCharacters(this.db) },
    });
  }

  queueUpdated(): void {
    this.bus.publish({ type: "queue.updated", data: { items: listQueue(this.db) } });
  }
}
