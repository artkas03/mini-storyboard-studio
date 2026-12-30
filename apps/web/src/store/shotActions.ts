import {
  isIncludedInRunAll,
  type SceneDetail,
  type ShotView,
  startRefusal,
  type Take,
} from "@storyboard/shared";

export type ShotAction =
  | { type: "generateAll" }
  | { type: "generate"; shotId: string }
  | { type: "approve"; shotId: string; takeId: string }
  | { type: "unapprove"; shotId: string };

/**
 * Shows an action before the server confirms it. The stored data stays untouched, so
 * a failed action disappears by itself, whatever events arrived meanwhile.
 */
export function withPending(detail: SceneDetail, pending: readonly ShotAction[]): SceneDetail {
  if (pending.length === 0) return detail;

  return { ...detail, shots: detail.shots.map((shot) => pending.reduce(applyAction, shot)) };
}

function applyAction(shot: ShotView, action: ShotAction): ShotView {
  if (action.type === "generateAll") return isIncludedInRunAll(shot) ? withQueuedTake(shot) : shot;
  if (action.shotId !== shot.id) return shot;

  switch (action.type) {
    case "generate":
      return startRefusal(shot) === null ? withQueuedTake(shot) : shot;
    case "approve":
      return { ...shot, approvedTakeId: action.takeId };
    case "unapprove":
      return { ...shot, approvedTakeId: null };
  }
}

function withQueuedTake(shot: ShotView): ShotView {
  const take: Take = {
    id: `pending-${shot.id}`,
    shotId: shot.id,
    shotVersion: shot.version,
    status: "queued",
    prompt: "",
    seed: "pending",
    imageUrl: null,
    error: null,
    errorCode: null,
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
  };

  return { ...shot, takes: [...shot.takes, take] };
}
