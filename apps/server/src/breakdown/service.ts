import type { BreakdownModel } from "@storyboard/shared";
import type { FastifyBaseLogger } from "fastify";
import { type Db, writeWhenAvailable } from "../db/open.ts";
import { listCharacters } from "../repositories/characters.ts";
import { getBreakdownModels } from "../repositories/models.ts";
import {
  type BreakdownError,
  completeBreakdown,
  failBreakdown,
  failInterruptedBreakdowns,
  getScene,
  startBreakdown,
} from "../repositories/scenes.ts";
import { getSettings } from "../repositories/settings.ts";
import { type LlmClient, LlmError } from "./llm.ts";
import { type BreakdownResult, runBreakdown } from "./run.ts";

const INTERRUPTED = "Розбиття перервав перезапуск сервера. Спробуйте ще раз.";
const NO_USABLE_ANSWER =
  "Модель не повернула придатного списку шотів. Текст сцени збережено, спробуйте ще раз.";
const CORRECTION_FAILED =
  "Не вдалося завершити виправлення: запит до Gemini не пройшов. Виправте позначені шоти або створіть сцену ще раз.";
const SERVER_ERROR = "Помилка сервера під час розбиття. Спробуйте ще раз.";

export class BreakdownService {
  private readonly running = new Map<string, { abort: AbortController; done: Promise<void> }>();

  constructor(
    private readonly db: Db,
    private readonly llm: LlmClient,
    private readonly log: Pick<FastifyBaseLogger, "info" | "warn" | "error">,
    private readonly onChange: (sceneId: string) => void = () => {},
    private readonly retryDelayMs?: number,
  ) {}

  /** Call once on start: work from the previous process will never finish. */
  recover(): void {
    failInterruptedBreakdowns(this.db, { code: "interrupted", message: INTERRUPTED });
  }

  /** Returns false when the scene is already being split or has shots. */
  start(sceneId: string): boolean {
    if (!startBreakdown(this.db, sceneId)) return false;

    const abort = new AbortController();
    const done = this.run(sceneId, abort.signal).finally(() => this.running.delete(sceneId));
    this.running.set(sceneId, { abort, done });
    this.notify(sceneId);

    return true;
  }

  /**
   * Nothing is saved or announced for the scene after this call, so there is nothing to
   * wait for: every step checks the signal first. Does nothing when no breakdown runs.
   */
  cancel(sceneId: string): void {
    this.running.get(sceneId)?.abort.abort();
  }

  async stop(): Promise<void> {
    const jobs = [...this.running.values()];
    for (const { abort } of jobs) abort.abort();
    await Promise.all(jobs.map((job) => job.done));
  }

  /** Never throws: nobody waits for the result, and an unhandled error would stop the server. */
  private async run(sceneId: string, signal: AbortSignal): Promise<void> {
    try {
      await this.split(sceneId, signal);
    } catch (error) {
      if (signal.aborted) return;
      // The scene stays `processing` until the next start marks it as interrupted.
      this.log.error({ sceneId, err: error }, "A failed breakdown could not be saved");
      return;
    }

    if (!signal.aborted) this.notify(sceneId);
  }

  private async split(sceneId: string, signal: AbortSignal): Promise<void> {
    try {
      const scene = getScene(this.db, sceneId);
      if (!scene) return;

      const { main, reserve } = getBreakdownModels(this.db);
      const context = {
        sourceText: scene.sourceText,
        characters: listCharacters(this.db),
        settings: getSettings(this.db),
        model: main.name,
        reserveModel: reserve?.name ?? null,
      };
      const result = await runBreakdown(this.llm, context, signal, (report) => {
        if (!signal.aborted) this.log.info({ sceneId, ...report }, "LLM request");
      });

      const isReserve = reserve !== null && result.model === reserve.name;
      const { name } = isReserve ? reserve : main;
      if (!signal.aborted) await this.save(sceneId, result, { name, isReserve }, signal);
    } catch (error) {
      if (!signal.aborted) await this.fail(sceneId, error, signal);
    }
  }

  /** The state is already saved, so a failure to announce it must not change the outcome. */
  private notify(sceneId: string): void {
    try {
      this.onChange(sceneId);
    } catch (error) {
      this.log.error({ sceneId, err: error }, "Scene change was not announced");
    }
  }

  private async save(
    sceneId: string,
    { answer, interruption, rejection }: BreakdownResult,
    model: BreakdownModel,
    signal: AbortSignal,
  ): Promise<void> {
    if (!answer) {
      this.log.warn({ sceneId, reason: rejection }, "No usable LLM answer");
      const reason = { code: "unusable_answer", message: NO_USABLE_ANSWER } as const;
      return this.saveFailure(sceneId, reason, signal);
    }

    if (interruption) this.log.warn({ sceneId, err: interruption }, "LLM correction failed");
    const warning = interruption && { code: interruption.code, message: CORRECTION_FAILED };

    await this.write(
      sceneId,
      () => completeBreakdown(this.db, sceneId, answer, model, warning),
      signal,
    );
  }

  private fail(sceneId: string, error: unknown, signal: AbortSignal): Promise<void> {
    if (error instanceof LlmError) {
      this.log.warn({ sceneId, err: error }, "LLM request failed");
      return this.saveFailure(sceneId, error, signal);
    }

    this.log.error({ sceneId, err: error }, "Breakdown failed");
    return this.saveFailure(sceneId, { code: "internal", message: SERVER_ERROR }, signal);
  }

  private saveFailure(sceneId: string, reason: BreakdownError, signal: AbortSignal): Promise<void> {
    return this.write(sceneId, () => failBreakdown(this.db, sceneId, reason), signal);
  }

  private write(sceneId: string, change: () => void, signal: AbortSignal): Promise<void> {
    return writeWhenAvailable(this.db, change, {
      signal,
      retryDelayMs: this.retryDelayMs,
      onRetry: (error) =>
        this.log.error({ sceneId, err: error }, "Saving a breakdown did not work, will try again"),
    });
  }
}
