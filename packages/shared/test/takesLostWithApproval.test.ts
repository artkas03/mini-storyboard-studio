import { expect, it } from "vitest";
import {
  type Character,
  describePerson,
  editEffect,
  type ShotView,
  type Take,
  takesLostWithApproval,
} from "../src/index.ts";

const MAYA: Character = { id: "maya", name: "Maya", look: "28, dark hair", outfit: "red dress" };
const outfits = { maya: "grey jacket" };

function take(id: string, look = MAYA.look, change: Partial<Take> = {}): Take {
  return {
    id,
    shotId: "shot",
    shotVersion: 2,
    status: "done",
    prompt: `${describePerson("maya", { outfits }, [{ ...MAYA, look }])}\nLocation: Rooftop`,
    seed: "seed",
    imageUrl: null,
    error: null,
    errorCode: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    startedAt: null,
    finishedAt: null,
    ...change,
  };
}

function shot(takes: Take[], change: Partial<ShotView> = {}): ShotView {
  return {
    id: "shot",
    sceneId: "scene",
    n: 1,
    duration: 3,
    characters: ["maya"],
    action: "Maya waits",
    line: null,
    location: "Rooftop",
    timeOfDay: "Night",
    outfits,
    version: 2,
    approvedTakeId: "a",
    issues: [],
    takes,
    ...change,
  };
}

const NEW_LOOK = "28, grey hair";
const changed = [{ ...MAYA, look: NEW_LOOK }];
const outdated = take("a", MAYA.look, { shotVersion: 1 });

it.each<[string, string[], ShotView, Character[]]>([
  ["nothing changed", [], shot([take("a")]), [MAYA]],
  ["the look changed", ["a"], shot([take("a")]), changed],
  ["a newer take shows the new look", ["a"], shot([take("a"), take("b", NEW_LOOK)]), changed],
  ["only the name changed", [], shot([take("a")]), [{ ...MAYA, name: "Anna" }]],
  ["only the default outfit changed", [], shot([take("a")]), [{ ...MAYA, outfit: "coat" }]],
  ["the take is outdated already", [], shot([outdated]), changed],
  ["the shot has no approval", [], shot([take("a")], { approvedTakeId: null }), changed],
  ["the changed character is not in the shot", [], shot([take("a")], { characters: [] }), changed],
])("a removed approval when %s outdates %j", (_case, ids, view, characters) => {
  expect(takesLostWithApproval(view, characters).map(({ id }) => id)).toEqual(ids);
  // The edit itself changes nothing that a picture shows.
  expect(editEffect(view, { duration: 4 })).toBe("keeps_takes");
});
