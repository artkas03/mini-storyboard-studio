import { MAX_CONCURRENT_GENERATIONS, type TakeErrorCode } from "@storyboard/shared";
import type { FastifyBaseLogger } from "fastify";
import { type Db, isUnavailable, withShortLockWait, writeWhenAvailable } from "../db/open.ts";
import type { Changes } from "../events/changes.ts";
import {
  completeTake,
  failTake,
  nextQueuedTake,
  type QueuedTake,
  startTake,
} from "../repositories/takes.ts";
import { ImageSourceError } from "../images/download.ts";
import type { ImageStore } from "../images/store.ts";
import { GenerationError, type ImageGenerator } from "./generator.ts";
import { requeueInterrupted } from "./recovery.ts";
import { runInTime } from "./timeLimit.ts";

const NO_IMAGE = "Не вдалося завантажити зображення з генератора. Запустіть ще раз.";

const RETRY_DELAY_MS = 5_000;
/** For the generator and the download of its image together. */
const GENERATION_TIMEOUT_MS = 2 * 60_000;

export interface QueueOptions {
  retryDelayMs?: number;
  timeoutMs?: number;
}

interface Job {
  sceneId: string;
  /** The result is not needed any more. */
  cancel: AbortController;
  /** The server stops and does not wait for the generator. */
  abandon: AbortController;
  done: Promise<void>;
}

type Outcome = { imageUrl: string } | { errorCode: TakeErrorCode; message: string };

const internalError: Outcome = {
  errorCode: "internal",
  message: "Помилка сервера під час генерації. Запустіть ще раз.",
};

export class GenerationQueue {
  /**
   * The limit counts these jobs, not database rows: deleting a scene removes its rows
   * at once, while a cancelled generation may still be running.
   */
  private readonly running = new Map<string, Job>();
  private stopped = false;
  private retryTimer: NodeJS.Timeout | undefined;
  private readonly retryDelayMs: number;
  private readonly timeoutMs: number;

  constructor(
    private readonly db: Db,
    private readonly generator: ImageGenerator,
    private readonly images: ImageStore,
    private readonly changes: Changes,
    private readonly log: Pick<FastifyBaseLogger, "warn" | "error">,
    options: QueueOptions = {},
  ) {
    this.retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS;
    this.timeoutMs = options.timeoutMs ?? GENERATION_TIMEOUT_MS;
  }

  /** Call once on start: generations of the previous process will never finish. */
  recover(): void {
    requeueInterrupted(this.db);
    this.advance();
  }

  /** Call after new takes are saved. */
  takesAdded(): void {
    this.advance();
  }

  /** Call after the scene is deleted from the database. */
  sceneDeleted(sceneId: string): void {
    for (const job of this.running.values()) {
      if (job.sceneId === sceneId) job.cancel.abort();
    }
    this.changes.queueUpdated();
  }

  /** Takes left in `generating` are queued again by `recover` on the next start. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.retryTimer);

    const jobs = [...this.running.values()];
    for (const { cancel, abandon } of jobs) {
      cancel.abort();
      abandon.abort();
    }
    await Promise.all(jobs.map((job) => job.done));
  }

  /** Never throws. Tries again by itself only while the database is unavailable. */
  private advance(): void {
    try {
      this.fillSlots();
      this.changes.queueUpdated();
    } catch (error) {
      this.log.error({ err: error }, "The queue could not continue");
      if (!isUnavailable(error)) return;

      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.advance(), this.retryDelayMs);
    }
  }

  private fillSlots(): void {
    while (!this.stopped && this.running.size < MAX_CONCURRENT_GENERATIONS) {
      const take = nextQueuedTake(this.db);
      if (!take) return;

      if (this.markStarted(take)) this.start(take);
      this.changes.shotUpdated(take.shotId);
    }
  }

  /** A take that can never be started ends with an error, so it does not block the queue. */
  private markStarted({ id }: QueuedTake): boolean {
    try {
      withShortLockWait(this.db, () => startTake(this.db, id));
      return true;
    } catch (error) {
      if (isUnavailable(error)) throw error;

      this.log.error({ takeId: id, err: error }, "A take could not be started");
      withShortLockWait(this.db, () => this.write(id, internalError));
      return false;
    }
  }

  private start(take: QueuedTake): void {
    const cancel = new AbortController();
    const abandon = new AbortController();
    const done = this.run(take, cancel.signal, abandon.signal);
    this.running.set(take.id, { sceneId: take.sceneId, cancel, abandon, done });
  }

  private async run(
    take: QueuedTake,
    cancelled: AbortSignal,
    abandoned: AbortSignal,
  ): Promise<void> {
    const outcome = await this.generate(take, cancelled, abandoned);

    try {
      if (await this.save(take.id, outcome, cancelled)) this.changes.shotUpdated(take.shotId);
    } catch (error) {
      if (!cancelled.aborted) {
        this.log.error({ takeId: take.id, err: error }, "A take could not be finished");
      }
    }

    this.running.delete(take.id);
    if (!this.stopped) this.advance();
  }

  private async generate(
    take: QueuedTake,
    cancelled: AbortSignal,
    abandoned: AbortSignal,
  ): Promise<Outcome> {
    try {
      const imageUrl = await runInTime((signal) => this.makeImage(take, signal), {
        timeoutMs: this.timeoutMs,
        cancelled,
        abandoned,
      });

      return { imageUrl };
    } catch (error) {
      const outcome = failureOf(error);

      if (!cancelled.aborted) {
        const level = outcome === internalError ? "error" : "warn";
        this.log[level]({ takeId: take.id, err: error }, "Generation failed");
      }
      return outcome;
    }
  }

  /** The image is stored first, so a take that is done always has its file. */
  private async makeImage({ id, prompt, seed }: QueuedTake, signal: AbortSignal): Promise<string> {
    const { imageUrl } = await this.generator.generate({ prompt, seed, signal });
    assertHttps(imageUrl);

    await this.images.save(id, imageUrl, signal);
    return imageUrl;
  }

  /**
   * The slot stays taken while the database is unavailable, so no work piles up that cannot be
   * saved. Returns false when the take was deleted meanwhile.
   */
  private async save(takeId: string, outcome: Outcome, cancelled: AbortSignal): Promise<boolean> {
    const write = (result: Outcome) =>
      writeWhenAvailable(this.db, () => this.write(takeId, result), {
        signal: cancelled,
        retryDelayMs: this.retryDelayMs,
        onRetry: (error) =>
          this.log.error({ takeId, err: error }, "Saving a take did not work, will try again"),
      });

    try {
      return await write(outcome);
    } catch (error) {
      if (cancelled.aborted) throw error;

      this.log.error({ takeId, err: error }, "A generation result cannot be saved");
      return write(internalError);
    }
  }

  private write(takeId: string, outcome: Outcome): boolean {
    return "imageUrl" in outcome
      ? completeTake(this.db, takeId, outcome.imageUrl)
      : failTake(this.db, takeId, outcome.errorCode, outcome.message);
  }
}

function failureOf(error: unknown): Outcome {
  if (error instanceof GenerationError) {
    return { errorCode: "generation_failed", message: error.message };
  }
  if (error instanceof ImageSourceError) {
    return { errorCode: "generation_failed", message: NO_IMAGE };
  }

  return internalError;
}

function assertHttps(imageUrl: string): void {
  if (new URL(imageUrl).protocol !== "https:") {
    throw new Error(`The generator returned a URL that is not https: ${imageUrl}`);
  }
}
