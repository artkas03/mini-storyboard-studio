import { type Character, describePerson, type Shot } from "@storyboard/shared";

type PromptShot = Pick<Shot, "characters" | "outfits" | "location" | "timeOfDay" | "action">;

export function buildImagePrompt(shot: PromptShot, characters: readonly Character[]): string {
  const people = shot.characters.map((id) => describePerson(id, shot, characters));

  return [
    ...people,
    `Location: ${shot.location}`,
    `Time of day: ${shot.timeOfDay}`,
    `Action: ${shot.action}`,
  ].join("\n");
}
