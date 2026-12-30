import { setTimeout as sleep } from "node:timers/promises";

export interface ImageRequest {
  prompt: string;
  seed: string;
  signal: AbortSignal;
}

export interface ImageGenerator {
  generate(request: ImageRequest): Promise<{ imageUrl: string }>;
}

export class GenerationError extends Error {}

export interface SimulationDeps {
  random: () => number;
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
}

const MIN_DURATION_MS = 5_000;
const MAX_DURATION_MS = 20_000;
const FAILURE_RATE = 0.2;

const realDeps: SimulationDeps = {
  random: Math.random,
  wait: (ms, signal) => sleep(ms, undefined, { signal }),
};

export function createSimulatedGenerator({ random, wait } = realDeps): ImageGenerator {
  return {
    async generate({ seed, signal }) {
      const duration = MIN_DURATION_MS + random() * (MAX_DURATION_MS - MIN_DURATION_MS);
      const fails = random() < FAILURE_RATE;

      await wait(duration, signal);

      if (fails) {
        throw new GenerationError("Генератор не зміг створити зображення. Запустіть ще раз.");
      }
      return { imageUrl: `https://picsum.photos/seed/${encodeURIComponent(seed)}/360/640` };
    },
  };
}
