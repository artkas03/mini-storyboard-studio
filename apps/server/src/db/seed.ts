import { type Character, DEFAULT_SETTINGS, type Model } from "@storyboard/shared";

export const SEED_MODEL: Omit<Model, "createdAt"> = {
  id: DEFAULT_SETTINGS.llmModelId,
  title: "Gemini 3.8 Flash",
  name: "gemini-3.8-flash",
};

export const SEED_CHARACTERS: readonly Character[] = [
  {
    id: "maya",
    name: "Maya",
    look: "28, long dark wavy hair, brown eyes",
    outfit: "red silk slip dress",
  },
  {
    id: "claire",
    name: "Claire",
    look: "30, short ash-blonde bob, grey eyes",
    outfit: "grey suit, white shirt",
  },
];
