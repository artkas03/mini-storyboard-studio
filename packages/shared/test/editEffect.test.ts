import { expect, it } from "vitest";
import { type EditEffect, editEffect, type UpdateShot } from "../src/index.ts";

const line = { speaker: "maya", text: "Wait" };
/** The breakdown stores texts untrimmed. */
const shot = { action: " Maya waits ", line, duration: 3, characters: ["maya", "claire"] };

it.each<[string, EditEffect, UpdateShot]>([
  ["nothing", "none", {}],
  ["every field with its old value", "none", shot],
  [
    "old values with other spaces",
    "none",
    { action: "Maya waits", line: { ...line, text: " Wait " } },
  ],
  ["a repeated character", "none", { characters: ["maya", "claire", "maya"] }],
  ["a new duration", "keeps_takes", { duration: 4 }],
  ["a new duration and old values", "keeps_takes", { ...shot, duration: 4 }],
  ["a new action", "outdates_takes", { action: "Maya leaves" }],
  ["a new text", "outdates_takes", { line: { ...line, text: "Go" } }],
  ["a new speaker", "outdates_takes", { line: { ...line, speaker: "claire" } }],
  ["no line", "outdates_takes", { line: null }],
  ["fewer characters", "outdates_takes", { characters: ["maya"] }],
  ["another order of characters", "outdates_takes", { characters: ["claire", "maya"] }],
  ["a new duration and a new action", "outdates_takes", { duration: 4, action: "Maya leaves" }],
])("an edit with %s: %s", (_case, effect, edit) => {
  expect(editEffect(shot, edit)).toBe(effect);
});

it("tells a new line in a silent shot", () => {
  expect(editEffect({ ...shot, line: null }, { line })).toBe("outdates_takes");
  expect(editEffect({ ...shot, line: null }, { line: null })).toBe("none");
});
