import type { BreakdownErrorCode } from "@storyboard/shared";
import { answerJsonSchema, type CheckContext, type CheckedAnswer, checkAnswer } from "./answer.ts";
import { withDeadline } from "./deadline.ts";
import { type LlmAnswerDetails, type LlmClient, LlmError, type LlmMessage } from "./llm.ts";
import { buildCorrectionPrompt, buildScenePrompt, buildSystemPrompt } from "./prompt.ts";

/** For all requests together, so that slow corrections do not add up. */
const BREAKDOWN_TIMEOUT_MS = 300_000;

export type UsableAnswer = Extract<CheckedAnswer, { usable: true }>;

export interface BreakdownResult {
  answer: UsableAnswer | null;
  /** The model that gave `answer`. */
  model: string | null;
  /** Set when a correction request failed, so corrections ended early. */
  interruption: LlmError | null;
  /** Why the last answer could not be used, for the log. */
  rejection: string | null;
}

export interface BreakdownContext extends CheckContext {
  /** The name that the provider knows. */
  model: string;
  /** Takes over for the rest of the breakdown when `model` is overloaded, silent or out of quota. */
  reserveModel: string | null;
}

/** One request to the model, for the log. Holds no scene text. */
export interface RequestReport extends LlmAnswerDetails {
  model: string;
  /** Starts from 1. */
  attempt: number;
  durationMs: number;
  outcome: "answered" | "unusable" | BreakdownErrorCode;
  /** Only for a usable answer. */
  problems?: number;
  /** Why the request failed, such as the limit that was reached. */
  reason?: string;
}

/**
 * First request plus up to `llmCorrectionAttempts` corrections. A request repeated with
 * the reserve model is not a correction. An LlmError passes through only while there is
 * no usable answer to keep.
 */
export function runBreakdown(
  llm: LlmClient,
  context: BreakdownContext,
  signal: AbortSignal,
  onRequest: (report: RequestReport) => void,
): Promise<BreakdownResult> {
  return withDeadline(signal, BREAKDOWN_TIMEOUT_MS, (deadline) =>
    requestAnswers(llm, context, deadline, onRequest),
  );
}

async function requestAnswers(
  llm: LlmClient,
  context: BreakdownContext,
  signal: AbortSignal,
  onRequest: (report: RequestReport) => void,
): Promise<BreakdownResult> {
  const send = createSender(llm, context, signal, onRequest);
  const scene: LlmMessage = { role: "user", text: buildScenePrompt(context) };

  let messages = [scene];
  let best: UsableAnswer | null = null;
  let bestModel: string | null = null;
  let rejection: string | null = null;

  for (let request = 0; request <= context.settings.llmCorrectionAttempts; request++) {
    let reply: Reply;
    try {
      reply = await send(messages);
    } catch (error) {
      if (best && error instanceof LlmError) {
        return { answer: best, model: bestModel, interruption: error, rejection };
      }
      throw error;
    }

    const { raw, model, report } = reply;
    const answer = checkAnswer(raw, context);
    if (answer.usable) {
      report({ outcome: "answered", problems: answer.problems });
      if (!best || !isWorse(answer, best)) {
        best = answer;
        bestModel = model;
      }
      if (answer.problems === 0) break;
    } else {
      report({ outcome: "unusable" });
      rejection = answer.reason;
    }

    messages = [
      scene,
      // The API may reject an empty message, so an empty answer is only described.
      ...(raw.trim() ? [{ role: "model" as const, text: raw }] : []),
      { role: "user", text: buildCorrectionPrompt(answer, context.characters) },
    ];
  }

  return { answer: best, model: bestModel, interruption: null, rejection };
}

type Outcome = Pick<RequestReport, "outcome" | "problems" | "reason">;

interface Reply {
  raw: string;
  model: string;
  /** The outcome is known only after the answer is checked. */
  report: (result: Outcome) => void;
}

/** Sends requests to the main model until it lets us down once, then to the reserve one. */
function createSender(
  llm: LlmClient,
  context: BreakdownContext,
  signal: AbortSignal,
  onRequest: (report: RequestReport) => void,
): (messages: LlmMessage[]) => Promise<Reply> {
  const system = buildSystemPrompt(context);
  let { model, reserveModel } = context;
  let attempt = 0;

  const request = async (messages: LlmMessage[]): Promise<Reply> => {
    const usedModel = model;
    const number = ++attempt;
    const startedAt = performance.now();
    let details: LlmAnswerDetails = {};

    const report = (result: Outcome) =>
      onRequest({
        model: usedModel,
        attempt: number,
        durationMs: Math.round(performance.now() - startedAt),
        ...details,
        ...result,
      });

    try {
      const raw = await llm.generate({
        model: usedModel,
        system,
        messages,
        jsonSchema: answerJsonSchema,
        signal,
        onDetails: (received) => {
          details = received;
        },
      });
      return { raw, model: usedModel, report };
    } catch (error) {
      report(failureOutcome(error));
      throw usedModel === context.model ? error : bothFailed(error);
    }
  };

  return async (messages) => {
    try {
      return await request(messages);
    } catch (error) {
      // An aborted signal means that the time for the whole breakdown is over.
      if (!reserveModel || !isUnavailable(error) || signal.aborted) throw error;

      model = reserveModel;
      reserveModel = null;
      return request(messages);
    }
  };
}

/** Only the cause of an LlmError is free of scene text and the key. */
function failureOutcome(error: unknown): Outcome {
  if (!(error instanceof LlmError)) return { outcome: "internal" };

  const { code, cause } = error;
  return { outcome: code, ...(cause instanceof Error && { reason: cause.message }) };
}

/** The user should know that the reserve model was tried as well. */
function bothFailed(error: unknown): unknown {
  if (!(error instanceof LlmError)) return error;

  const { code, message, cause } = error;
  return new LlmError(code, `Не спрацювала ні основна модель, ні запасна. ${message}`, { cause });
}

/** Google counts rate limits for each model, so another one may still have room. */
const UNAVAILABLE: readonly BreakdownErrorCode[] = ["overloaded", "timeout", "rate_limited"];

function isUnavailable(error: unknown): boolean {
  return error instanceof LlmError && UNAVAILABLE.includes(error.code);
}

/** Lost words go first: a flagged shot can be fixed by hand, but a lost line has no shot. */
function isWorse(answer: UsableAnswer, best: UsableAnswer): boolean {
  if (answer.lostWords !== best.lostWords) return answer.lostWords > best.lostWords;
  return answer.problems > best.problems;
}
