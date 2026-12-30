import { expect, it } from "vitest";
import { isIncludedInRunAll, type ShotView, type Take, type TakeStatus } from "../src/index.ts";

/** Every take has the same `createdAt`: only the place in the list tells which is the newest. */
function take(status: TakeStatus, shotVersion = 2): Take {
  return {
    id: "take",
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

const issues: ShotView["issues"] = [{ code: "text_changed", message: "Репліку змінено." }];
const approved = { approvedTakeId: "take" };

it.each<[string, boolean, ShotView]>([
  ["has no takes", true, shot([])],
  ["has only an outdated image", true, shot([take("done", 1)])],
  ["has only a failed take", true, shot([take("error")])],
  ["has a failed take after a good image", true, shot([take("done"), take("error")])],
  ["has a good image after a failed take", false, shot([take("error"), take("done")])],
  ["has a good image", false, shot([take("done")])],
  ["is approved", false, shot([take("done")], approved)],
  ["is approved and has a failed newest take", false, shot([take("done"), take("error")], approved)],
  ["waits in the queue", false, shot([take("error"), take("queued")])],
  ["is being generated", false, shot([take("done", 1), take("generating")])],
  ["has issues", false, shot([], { issues })],
  ["has issues and a failed newest take", false, shot([take("done"), take("error")], { issues })],
])('"run all" and a shot that %s: %s', (_case, isIncluded, view) => {
  expect(isIncludedInRunAll(view)).toBe(isIncluded);
});
