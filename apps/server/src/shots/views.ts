import { checkShot, type Shot, type ShotView } from "@storyboard/shared";
import type { Db } from "../db/open.ts";
import { listCharacters } from "../repositories/characters.ts";
import { getSettings } from "../repositories/settings.ts";
import { findSceneId, listShots } from "../repositories/shots.ts";
import { listTakes } from "../repositories/takes.ts";

export function readShotViews(db: Db, sceneId: string): ShotView[] {
  const settings = getSettings(db);
  const characterIds = listCharacters(db).map((c) => c.id);
  const takes = listTakes(db, sceneId);

  return listShots(db, sceneId).map(({ breakdownIssues, ...shot }) => ({
    ...shot,
    issues: [...checkShot(shot, settings, characterIds), ...breakdownIssues],
    takes: takes.filter((take) => take.shotId === shot.id),
  }));
}

export function readShotView(db: Db, shotId: string): ShotView | null {
  const sceneId = findSceneId(db, shotId);
  if (!sceneId) return null;

  return readShotViews(db, sceneId).find((shot) => shot.id === shotId) ?? null;
}

export function readShot(db: Db, shotId: string): Shot | null {
  const sceneId = findSceneId(db, shotId);
  if (!sceneId) return null;

  return listShots(db, sceneId).find((shot) => shot.id === shotId) ?? null;
}
