import type { Scene, SceneList, SceneListItem } from "@storyboard/shared";
import type { Db } from "../db/open.ts";
import { countArchivedScenes, listScenes, type ScenePosition } from "../repositories/scenes.ts";
import { getProgress } from "../repositories/shots.ts";

const PAGE_SIZE = 30;

export function readSceneList(db: Db, archived: boolean, after: ScenePosition | null): SceneList {
  // One more than a page shows whether there is a next one.
  const found = listScenes(db, { archived, after, limit: PAGE_SIZE + 1 });
  const page = found.slice(0, PAGE_SIZE);
  const last = page.at(-1);

  return {
    scenes: page.map((scene) => toListItem(db, scene)),
    nextCursor: last && found.length > PAGE_SIZE ? toCursor(last) : null,
    archivedCount: countArchivedScenes(db),
  };
}

function toListItem(db: Db, { sourceText: _, ...scene }: Scene): SceneListItem {
  return { ...scene, progress: getProgress(db, scene.id) };
}

/** A position instead of a scene id: that scene may be deleted before the next request. */
const toCursor = ({ createdAt, id }: ScenePosition) => `${createdAt}_${id}`;

/** Returns null when the text is not a cursor. */
export function parseCursor(cursor: string): ScenePosition | null {
  const [, createdAt, id] = /^(\d{4}-\d\d-\d\dT[\d:.]+Z)_(.+)$/.exec(cursor) ?? [];

  return createdAt && id ? { createdAt, id } : null;
}
