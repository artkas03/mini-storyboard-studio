import type { Db } from "../../src/db/open.ts";
import type { ImageGenerator } from "../../src/generation/generator.ts";
import type { ImageStore } from "../../src/images/store.ts";
import { insertShots } from "../../src/repositories/shots.ts";
import { validShots } from "./rooftop.ts";

export interface HeldGeneration {
  prompt: string;
  seed: string;
  signal: AbortSignal;
  succeed: (imageUrl?: string) => void;
  fail: (error: Error) => void;
}

/** Every generation runs until the test ends it, even an aborted one. */
export function heldGenerator() {
  const started: HeldGeneration[] = [];
  let running = 0;
  let maxRunning = 0;

  const generator: ImageGenerator = {
    async generate({ prompt, seed, signal }) {
      running += 1;
      maxRunning = Math.max(maxRunning, running);

      try {
        return await new Promise<{ imageUrl: string }>((resolve, reject) => {
          started.push({
            prompt,
            seed,
            signal,
            succeed: (imageUrl = `https://example.com/${seed}`) => resolve({ imageUrl }),
            fail: reject,
          });
        });
      } finally {
        running -= 1;
      }
    },
  };

  /** From now on cancelling ends a generation, so that a server can stop. */
  function endWhenCancelled(): void {
    for (const { signal, succeed } of started) {
      if (signal.aborted) succeed();
      else signal.addEventListener("abort", () => succeed());
    }
  }

  return {
    generator,
    started,
    endWhenCancelled,
    running: () => running,
    maxRunning: () => maxRunning,
  };
}

/** Accepts every image and keeps nothing, so a test cannot reach the network or the disk. */
export const noImages: ImageStore = {
  save: async () => {},
  read: async () => null,
  remove: async () => {},
};

/** A split scene whose shots have no issues. Returns the shot ids in order. */
export function addScene(db: Db, id: string, shotCount: number): string[] {
  db.prepare(
    `INSERT INTO scenes (id, title, source_text, breakdown_status, created_at)
     VALUES (?, ?, 'x', 'ready', '2026-01-01T00:00:00.000Z')`,
  ).run(id, `Scene ${id}`);

  const { outfits, ...shot } = validShots()[6]!;
  const draft = {
    ...shot,
    outfits: Object.fromEntries(outfits.map(({ character, outfit }) => [character, outfit])),
  };
  insertShots(
    db,
    id,
    Array.from({ length: shotCount }, () => ({ draft, textIssues: [], limitIssues: [] })),
  );

  return db.prepare("SELECT id FROM shots WHERE scene_id = ? ORDER BY n").pluck().all(id) as string[];
}
