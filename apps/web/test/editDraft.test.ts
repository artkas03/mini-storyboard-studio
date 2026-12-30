import { DEFAULT_SETTINGS, type ShotView, type UpdateShot } from "@storyboard/shared";
import { describe, expect, it } from "vitest";
import {
  changedFields,
  fittingDuration,
  limitErrors,
  lossNote,
  missingErrors,
  toDraft,
} from "../src/board/editDraft.ts";
import { shotView, take } from "./fakes.ts";

const characters = [{ id: "maya", name: "Maya", look: "", outfit: "" }];
const LONG_LINE = "one two three four five six seven eight nine ten";
const shot = shotView();
const draft = toDraft(shot);

describe("changedFields", () => {
  it("shows a duration with a comma and sends a number", () => {
    const half = { ...shot, duration: 3.5 };
    expect(toDraft(half).duration).toBe("3,5");
    expect(changedFields(half, toDraft(half))).toEqual({});
    expect(changedFields(half, { ...toDraft(half), duration: "4,5" })).toEqual({ duration: 4.5 });
  });

  it("sends nothing when nothing was changed", () => {
    expect(changedFields(shot, draft)).toEqual({});
  });

  it("leaves an untouched line out, because sending it would clear its remarks", () => {
    expect(changedFields(shot, { ...draft, action: "Maya sits." })).toEqual({
      action: "Maya sits.",
    });
  });

  it("sends an untouched line when it is accepted", () => {
    expect(changedFields(shot, draft, true)).toEqual({ line: shot.line });
  });

  it("sends null when nobody speaks any more", () => {
    expect(changedFields(shot, { ...draft, speaker: "" })).toEqual({ line: null });
  });
});

describe("lossNote", () => {
  const maya = { id: "maya", name: "Maya", look: "28, brown eyes", outfit: "" };
  const done = { takes: [take("a", "done")] };
  const approved = { ...done, approvedTakeId: "a" };
  const outdated = { version: 2, ...done };
  const generating = { takes: [take("a", "generating")] };
  const another = { takes: [take("a", "done"), take("b", "generating")] };
  const duration = { duration: 4 };
  const both = { duration: 4, action: "Maya sits." };
  const outdates = "Кадр застаріє: потрібна нова генерація.";

  it.each<[string, Partial<ShotView>, UpdateShot, string | null]>([
    ["nothing changed", approved, {}, null],
    ["approved, duration", approved, duration, "Затвердження зніметься."],
    ["approved, action", approved, { action: "Maya sits." }, `Затвердження зніметься. ${outdates}`],
    ["approved, duration and action", approved, both, `Затвердження зніметься. ${outdates}`],
    ["not approved, duration", done, duration, null],
    ["not approved, line", done, { line: null }, outdates],
    ["not approved, characters", done, { characters: [] }, outdates],
    ["no picture", {}, both, null],
    ["an outdated picture", outdated, both, null],
    ["the first picture is generating", generating, both, "Кадр, що генерується, застаріє."],
    ["the first picture is generating, duration", generating, duration, null],
    ["the first picture waits in the queue", { takes: [take("a", "queued")] }, both, null],
    ["an outdated picture is generating", { version: 2, ...generating }, both, null],
    ["a picture, and another one is generating", another, both, outdates],
  ])("%s", (_, overrides, edit, expected) => {
    expect(lossNote(shotView(overrides), edit, [maya])).toBe(expected);
  });

  it("warns about a picture that only the approval keeps", () => {
    const shot = shotView(approved);
    const changed = [{ ...maya, look: "29, short hair" }];
    expect(lossNote(shot, duration, changed)).toBe(`Затвердження зніметься. ${outdates}`);
    expect(lossNote(shotView(done), duration, changed)).toBeNull();

    const fresh = { ...take("fresh", "done"), prompt: "Maya: 29, short hair; wearing red silk slip dress\n" };
    const withFresh = { ...shot, takes: [...shot.takes, fresh] };
    expect(lossNote(withFresh, duration, changed)).toBe("Затвердження зніметься.");
    expect(lossNote(shot, duration, [])).toBe("Затвердження зніметься.");
  });
});

describe("errors", () => {
  it("names the field of every broken limit", () => {
    const broken = { ...draft, duration: "99", characters: ["nobody"] };
    const errors = limitErrors(broken, DEFAULT_SETTINGS, characters);
    expect(Object.keys(errors).sort()).toEqual(["characters", "duration"]);
  });

  it("finds a line that is too long for the duration", () => {
    const long = { ...draft, text: LONG_LINE };
    expect(limitErrors(long, DEFAULT_SETTINGS, characters).line).toBeTruthy();
    expect(limitErrors({ ...long, duration: "4" }, DEFAULT_SETTINGS, characters)).toEqual({});
  });

  it("finds empty fields", () => {
    const empty = { ...draft, duration: "", action: " ", text: "" };
    expect(Object.keys(missingErrors(empty)).sort()).toEqual(["action", "duration", "line"]);
  });
});

it("offers the shortest duration that fits, if there is one", () => {
  expect(fittingDuration(10, DEFAULT_SETTINGS)).toBe(4);
  expect(fittingDuration(1000, DEFAULT_SETTINGS)).toBeNull();
});
