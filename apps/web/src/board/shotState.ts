import {
  type Character,
  countWords,
  type Queue,
  type ShotView,
  startRefusal,
  type Take,
  takeImagePath,
  takeRefusal,
  takesLostWithApproval,
  type ValidationIssue,
} from "@storyboard/shared";
import { isWaiting } from "../store/useQueue.ts";
import { TEXTS } from "../texts.ts";

export type ShotStatus =
  | "idle"
  | "queued"
  | "generating"
  | "ready"
  | "approved"
  | "error"
  | "fix";

const isActive = (take: Take) => take.status === "queued" || take.status === "generating";
export const isStale = (take: Take, shot: ShotView) => take.shotVersion !== shot.version;

export const activeTake = (shot: ShotView) => shot.takes.find(isActive);
export const doneTakes = (shot: ShotView) => shot.takes.filter((take) => take.status === "done");

export const hasCurrentImage = (shot: ShotView) => doneTakes(shot).some((take) => !isStale(take, shot));

/** The last generation failed and nothing has changed since. */
export function lastFailure(shot: ShotView): Take | undefined {
  const last = shot.takes.at(-1);
  return last?.status === "error" && !isStale(last, shot) ? last : undefined;
}

export function shotStatus(shot: ShotView): ShotStatus {
  if (shot.issues.length > 0) return "fix";

  const active = activeTake(shot);
  if (active) return active.status === "generating" ? "generating" : "queued";

  if (shot.approvedTakeId) return "approved";
  if (lastFailure(shot)) return "error";

  return hasCurrentImage(shot) ? "ready" : "idle";
}

/** Place among the waiting takes of all scenes; undefined until the queue is known. */
export function queuePlace(queue: Queue | undefined, shotId: string): number | undefined {
  const waiting = queue?.items.filter(isWaiting) ?? [];
  const index = waiting.findIndex((item) => item.shotId === shotId);

  return index < 0 ? undefined : index + 1;
}

/** Our own copy: the generator's link may expire. Null while there is no picture. */
export const pictureUrl = (take: Take): string | null =>
  take.status === "done" && take.imageUrl !== null ? takeImagePath(take.id) : null;

/** Tiles of 32px with gaps of 4px in the narrowest card (405px, see index.css). */
const TILES_IN_CARD = 5;

/**
 * What fits in one line on the card: the approved and the shown take, then the newest ones, in
 * the order of their numbers. The last tile is left for the number of hidden takes.
 */
export function takesInCard(shot: ShotView, shownId: string | undefined): Take[] {
  const takes = doneTakes(shot);
  if (takes.length <= TILES_IN_CARD) return takes;

  const isPinned = ({ id }: Take) => id === shot.approvedTakeId || id === shownId;
  const places = TILES_IN_CARD - 1 - takes.filter(isPinned).length;
  const newest = takes.filter((take) => !isPinned(take)).slice(-places);

  return takes.filter((take) => isPinned(take) || newest.includes(take));
}

export const takeNumber = (shot: ShotView, take: Take) => shot.takes.indexOf(take) + 1;

export interface PickedTake {
  takeId: string;
  /** The newest finished take at that moment. */
  newestId: string | undefined;
  /** The version of the shot at that moment. */
  version: number;
}

export const pickTake = (shot: ShotView, takeId: string): PickedTake => ({
  takeId,
  newestId: doneTakes(shot).at(-1)?.id,
  version: shot.version,
});

/**
 * A new take takes the place of the picked one, unless the shot is already approved: then
 * the picture does not change by itself. A pick never outlives a change of the approval,
 * see `followApprovals`.
 */
export function shownTake(shot: ShotView, picked: PickedTake | null): Take | undefined {
  const done = doneTakes(shot);
  const newest = done.at(-1);

  const pickIsCurrent = picked && (picked.newestId === newest?.id || shot.approvedTakeId !== null);
  const chosen = pickIsCurrent ? done.find((take) => take.id === picked.takeId) : undefined;
  // The shot changed since the pick and outdated it, but not every take.
  if (chosen && picked?.version !== shot.version && isStale(chosen, shot) && hasCurrentImage(shot)) {
    return done.findLast((take) => !isStale(take, shot));
  }

  return chosen ?? done.find((take) => take.id === shot.approvedTakeId) ?? newest;
}

const REMARKS: readonly ValidationIssue["code"][] = [
  "text_changed",
  "text_out_of_order",
  "text_missing",
  "wrong_speaker",
];

/** Differences from the scene text. Unlike broken limits, Anya may accept them. */
export const isRemark = (issue: ValidationIssue) => REMARKS.includes(issue.code);

export const canApprove = (take: Take, shot: ShotView) =>
  take.id !== shot.approvedTakeId && takeRefusal(shot, take.id) === null;

/** Without the approval no good take remains: all show an old look. */
export function losesPicture(shot: ShotView, characters: readonly Character[]): boolean {
  // Nothing is known about the looks until the list is read.
  if (characters.length === 0) return false;

  const lost = takesLostWithApproval(shot, characters);
  const good = doneTakes(shot).filter((take) => !isStale(take, shot));
  return good.length > 0 && good.every(({ id }) => lost.some((take) => take.id === id));
}

/** What "generate" is called for this shot; null when a new take cannot be started now. */
export function generateLabel(shot: ShotView): string | null {
  if (startRefusal(shot) !== null) return null;
  return shot.takes.length > 0 ? TEXTS.shot.generateAgain : TEXTS.shot.generate;
}

/** Splits a line after the last word that still fits. */
export function splitAtLimit(text: string, limit: number): [fits: string, extra: string] {
  const parts = text.split(/(?<=\s)/);
  let fits = "";

  for (const part of parts) {
    if (countWords(fits + part) > limit) break;
    fits += part;
  }

  return [fits, text.slice(fits.length)];
}
