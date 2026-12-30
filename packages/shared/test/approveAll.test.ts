import { expect, it } from "vitest";
import {
  type ApprovalSkipReason,
  approveAllRefusal,
  type ShotView,
  type Take,
  type TakeStatus,
  takeRefusal,
} from "../src/index.ts";

function take(id: string, status: TakeStatus, shotVersion = 2): Take {
  return {
    id,
    shotId: "shot",
    shotVersion,
    status,
    prompt: "",
    seed: "seed",
    imageUrl: null,
    error: null,
    errorCode: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    startedAt: null,
    finishedAt: null,
  };
}

function shot(takes: Take[], change: Partial<ShotView> = {}): ShotView {
  return {
    id: "shot",
    sceneId: "scene",
    n: 1,
    duration: 3,
    characters: [],
    action: "Maya waits",
    line: null,
    location: "Rooftop",
    timeOfDay: "Night",
    outfits: {},
    version: 2,
    approvedTakeId: null,
    issues: [],
    takes,
    ...change,
  };
}

const good = take("good", "done");
const issues: ShotView["issues"] = [{ code: "text_changed", message: "Репліку змінено." }];

/** The last column: can the same take be approved by hand. */
it.each<[string, ApprovalSkipReason | null, ShotView, boolean]>([
  ["has a good take", null, shot([good]), true],
  ["has a newer good take", null, shot([good, take("b", "done")]), true],
  ["has a good take after a failed one", null, shot([take("b", "error"), good]), true],
  ["has a failed newest take", "last_take_failed", shot([good, take("b", "error")]), true],
  ["has a waiting take", "active_take", shot([good, take("b", "queued")]), true],
  ["has a generating take", "active_take", shot([good, take("b", "generating")]), true],
  ["has issues", "has_issues", shot([good], { issues }), true],
  ["is approved", "already_approved", shot([good], { approvedTakeId: "b" }), true],
  ["has only an outdated take", "stale", shot([take("good", "done", 1)]), false],
  ["has no such take", "take_not_found", shot([take("b", "done")]), false],
  ["has no takes", "take_not_found", shot([]), false],
])('"approve all" and a shot that %s: %s', (_case, reason, view, isAllowedByHand) => {
  expect(approveAllRefusal(view, "good")).toBe(reason);
  expect(takeRefusal(view, "good") === null).toBe(isAllowedByHand);
});
