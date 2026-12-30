import { type ApprovalPair, approveAllRefusal, type ShotView } from "@storyboard/shared";
import { pictureUrl, shownTake } from "./shotState.ts";
import type { Picks } from "./usePicks.ts";
import { useLoaded } from "./usePicture.ts";

/** The shown takes that "approve all" would approve now. */
export function useApprovable(shots: readonly ShotView[], picks: Picks): ApprovalPair[] {
  const shown = shots.flatMap((shot) => {
    const take = shownTake(shot, picks[shot.id] ?? null);
    const isIncluded = take && approveAllRefusal(shot, take.id) === null;

    return isIncluded ? [{ shotId: shot.id, takeId: take.id, url: pictureUrl(take) }] : [];
  });
  const loaded = useLoaded(shown.map(({ url }) => url));

  return shown
    .filter((_, index) => loaded[index])
    .map(({ shotId, takeId }) => ({ shotId, takeId }));
}
