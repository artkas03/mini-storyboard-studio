import { isIncludedInRunAll, type ShotView } from "@storyboard/shared";
import { shotStatus } from "./shotState.ts";

const TURNS = ["fix", "error", "ready"] as const;
type TurnStatus = (typeof TURNS)[number];

/** A shot that waits for Anya. */
export interface TurnItem {
  shotId: string;
  n: number;
  status: TurnStatus;
}

export interface BoardSummary {
  approved: number;
  runnable: number;
  /** Everything that can be run has failed before. */
  isRetry: boolean;
  turns: TurnItem[];
}

export function summarize(shots: readonly ShotView[]): BoardSummary {
  const runnable = shots.filter(isIncludedInRunAll);

  return {
    approved: shots.filter((shot) => shot.approvedTakeId !== null).length,
    runnable: runnable.length,
    isRetry: runnable.every((shot) => shotStatus(shot) === "error"),
    turns: TURNS.flatMap((status) => shotsWith(shots, status)),
  };
}

function shotsWith(shots: readonly ShotView[], status: TurnStatus): TurnItem[] {
  return shots
    .filter((shot) => shotStatus(shot) === status)
    .map(({ id, n }) => ({ shotId: id, n, status }));
}
