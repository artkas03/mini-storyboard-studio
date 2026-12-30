import {
  type ApprovalPair,
  type ApproveAllResult,
  approveAllRefusal,
  type ShotView,
  type Take,
  type TakeRefusal,
  takeRefusal,
  takesLostWithApproval,
} from "@storyboard/shared";
import type { Db } from "../db/open.ts";
import { listCharacters } from "../repositories/characters.ts";
import { removeApproval, saveApproval, saveShotEdit } from "../repositories/shots.ts";
import { setTakeVersion } from "../repositories/takes.ts";
import { readShot, readShotView, readShotViews } from "./views.ts";

/** Returns null when the take is approved. */
export function approveTake(
  db: Db,
  shotId: string,
  takeId: string,
): "shot_not_found" | TakeRefusal | null {
  const shot = readShotView(db, shotId);
  if (!shot) return "shot_not_found";

  const refusal = takeRefusal(shot, takeId);
  if (!refusal) saveApproval(db, shotId, takeId);

  return refusal;
}

/** Approves what it can and tells why the rest was left out. */
export function approveAll(
  db: Db,
  sceneId: string,
  pairs: readonly ApprovalPair[],
): ApproveAllResult {
  const shots = new Map(readShotViews(db, sceneId).map((shot) => [shot.id, shot]));
  const result: ApproveAllResult = { approved: [], skipped: [] };

  db.transaction(() => {
    for (const { shotId, takeId } of pairs) {
      const shot = shots.get(shotId);
      const reason = shot ? approveAllRefusal(shot, takeId) : "shot_not_found";
      if (reason) {
        result.skipped.push({ shotId, takeId, reason });
        continue;
      }

      saveApproval(db, shotId, takeId);
      result.approved.push({ shotId, takeId });
      // The list may name a shot twice.
      if (shot) shot.approvedTakeId = takeId;
    }
  })();

  return result;
}

/**
 * Removes only the given approvals: a shot where another take was approved later keeps it.
 * Returns the ids of the shots that lost their approval.
 */
export function undoApprovals(db: Db, sceneId: string, pairs: readonly ApprovalPair[]): string[] {
  return db.transaction(() =>
    pairs
      .filter(({ shotId, takeId }) => {
        const shot = readShot(db, shotId);
        if (shot?.sceneId !== sceneId || shot.approvedTakeId !== takeId) return false;

        return withdrawApproval(db, shotId);
      })
      .map(({ shotId }) => shotId),
  )();
}

/** Returns false when there was no approval to remove. */
export function withdrawApproval(db: Db, shotId: string): boolean {
  return db.transaction(() => {
    const view = readShotView(db, shotId);
    if (!view || !removeApproval(db, shotId)) return false;

    outdate(db, view, takesLostWithApproval(view, listCharacters(db)));
    return true;
  })();
}

/** The version is raised, and the other current takes go along with it. */
function outdate(db: Db, view: ShotView, lost: readonly Take[]): void {
  const shot = readShot(db, view.id);
  if (!shot || lost.length === 0) return;

  saveShotEdit(db, shot);
  for (const take of view.takes) {
    if (take.shotVersion === view.version && !lost.includes(take)) {
      setTakeVersion(db, take.id, view.version + 1);
    }
  }
}
