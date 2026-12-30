import type { ShotView } from "@storyboard/shared";
import { useCallback, useState } from "react";
import { type PickedTake, pickTake, shownTake } from "./shotState.ts";

export type Picks = Readonly<Record<string, PickedTake>>;

interface PicksState {
  picks: Picks;
  /** The approved take of each shot when the picks were last brought up to date. */
  approved: Readonly<Record<string, string | null>>;
}

/** Which take each card shows by the user's choice. */
export function usePicks(shots: readonly ShotView[]) {
  const [state, setState] = useState<PicksState>({ picks: {}, approved: {} });

  // While rendering, not in an effect: no card may show the wrong take even for a moment.
  const current = followApprovals(state, shots);
  if (current !== state) setState(current);

  const pick = useCallback(
    (shotId: string, picked: PickedTake) =>
      setState((last) => ({ ...last, picks: { ...last.picks, [shotId]: picked } })),
    [],
  );

  return { picks: current.picks, pick };
}

/**
 * An approval, wherever it came from, becomes the choice of the card. When it is removed,
 * the card stays on what it shows. Returns the same state when no approval has changed.
 */
function followApprovals(state: PicksState, shots: readonly ShotView[]): PicksState {
  const changed = shots.filter((shot) => state.approved[shot.id] !== shot.approvedTakeId);
  if (changed.length === 0) return state;

  const picks = { ...state.picks };
  const approved = { ...state.approved };

  for (const shot of changed) {
    const before = approved[shot.id];
    approved[shot.id] = shot.approvedTakeId;
    if (before === undefined) continue;

    if (shot.approvedTakeId !== null) {
      picks[shot.id] = pickTake(shot, shot.approvedTakeId);
      continue;
    }
    const last = shownTake({ ...shot, approvedTakeId: before }, picks[shot.id] ?? null);
    // Its own version: the removal may have outdated it, and then a good take is shown.
    if (last) picks[shot.id] = { ...pickTake(shot, last.id), version: last.shotVersion };
  }

  return { picks, approved };
}
