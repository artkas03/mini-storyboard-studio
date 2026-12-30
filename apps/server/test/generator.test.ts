import { describe, expect, it } from "vitest";
import { SEED_CHARACTERS } from "../src/db/seed.ts";
import { createSimulatedGenerator, GenerationError } from "../src/generation/generator.ts";
import { buildImagePrompt } from "../src/generation/prompt.ts";

/** Answers with the given numbers in turn: the first sets the duration, the second the outcome. */
function simulate(...numbers: number[]) {
  const waits: number[] = [];
  const generator = createSimulatedGenerator({
    random: () => numbers.shift()!,
    wait: async (ms) => {
      waits.push(ms);
    },
  });
  const result = generator.generate({
    prompt: "p",
    seed: "word",
    signal: new AbortController().signal,
  });

  return { result, waits };
}

describe("the simulated generator", () => {
  it("returns a picsum image for the seed", async () => {
    await expect(simulate(0, 0.2).result).resolves.toEqual({
      imageUrl: "https://picsum.photos/seed/word/360/640",
    });
  });

  it.each([
    [0, 5_000],
    [0.5, 12_500],
    [0.9999, 19_998.5],
  ])("turns random %s into %s ms", async (random, ms) => {
    const { result, waits } = simulate(random, 0.5);
    await result;
    expect(waits).toEqual([ms]);
  });

  it("fails in one case of five, only after the wait", async () => {
    const { result, waits } = simulate(0, 0.1999);
    await expect(result).rejects.toThrow(GenerationError);
    expect(waits).toHaveLength(1);
  });

  it("stops waiting when it is cancelled", async () => {
    const abort = new AbortController();
    const result = createSimulatedGenerator().generate({
      prompt: "p",
      seed: "s",
      signal: abort.signal,
    });

    abort.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("the image prompt", () => {
  it("holds looks, the outfits of this shot, location, time of day and action", () => {
    const prompt = buildImagePrompt(
      {
        characters: ["maya", "claire"],
        outfits: { maya: "grey jacket", claire: "white shirt" },
        location: "Rooftop, railing",
        timeOfDay: "night",
        action: "Claire joins Maya",
      },
      SEED_CHARACTERS,
    );

    expect(prompt).toBe(
      [
        "Maya: 28, long dark wavy hair, brown eyes; wearing grey jacket",
        "Claire: 30, short ash-blonde bob, grey eyes; wearing white shirt",
        "Location: Rooftop, railing",
        "Time of day: night",
        "Action: Claire joins Maya",
      ].join("\n"),
    );
  });
});
