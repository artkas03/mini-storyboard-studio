import type { BreakdownErrorCode, ValidationIssue } from "@storyboard/shared";
import { answerJsonSchema, type CheckContext, type CheckedAnswer, checkAnswer } from "./answer.ts";
import { withDeadline } from "./deadline.ts";
import { type LlmAnswerDetails, type LlmClient, LlmError, type LlmMessage } from "./llm.ts";
import { buildCorrectionPrompt, buildScenePrompt, buildSystemPrompt } from "./prompt.ts";

const BREAKDOWN_TIMEOUT_MS = 300_000;

export type UsableAnswer = Extract<CheckedAnswer, { usable: true }>;

export interface BreakdownResult {
  answer: UsableAnswer | null;
  model: string | null;
  interruption: LlmError | null;
  rejection: string | null;
}

export interface BreakdownContext extends CheckContext {
  model: string;
  reserveModel: string | null;
}

/** One request to the model, for the log. Holds no scene text. */
export interface RequestReport extends LlmAnswerDetails {
  model: string;
  attempt: number;
  durationMs: number;
  outcome: "answered" | "unusable" | BreakdownErrorCode;
  problems?: number;
  issues?: IssueCounts;
  reason?: string;
}

type IssueCounts = Partial<Record<ValidationIssue["code"], number>>;

export interface ModelSwitch {
  fromModel: string;
  toModel: string;
  reason: BreakdownErrorCode;
}

export function runBreakdown(
  llm: LlmClient,
  context: BreakdownContext,
  signal: AbortSignal,
  onRequest: (report: RequestReport) => void,
  onSwitch: (change: ModelSwitch) => void = () => {},
): Promise<BreakdownResult> {
  return withDeadline(signal, BREAKDOWN_TIMEOUT_MS, (deadline) =>
    requestAnswers(llm, context, deadline, onRequest, onSwitch),
  );
}

async function requestAnswers(
  llm: LlmClient,
  context: BreakdownContext,
  signal: AbortSignal,
  onRequest: (report: RequestReport) => void,
  onSwitch: (change: ModelSwitch) => void,
): Promise<BreakdownResult> {
  const send = createSender(llm, context, signal, onRequest, onSwitch);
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
      report({ outcome: "answered", problems: answer.problems, issues: countIssues(answer) });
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

function countIssues({ shots, sceneIssues }: UsableAnswer): IssueCounts {
  const shotIssues = shots.flatMap((shot) => [...shot.limitIssues, ...shot.textIssues]);

  const counts: IssueCounts = {};
  for (const { code } of [...sceneIssues, ...shotIssues]) counts[code] = (counts[code] ?? 0) + 1;
  return counts;
}

type Outcome = Pick<RequestReport, "outcome" | "problems" | "issues" | "reason">;

interface Reply {
  raw: string;
  model: string;
  report: (result: Outcome) => void;
}

function createSender(
  llm: LlmClient,
  context: BreakdownContext,
  signal: AbortSignal,
  onRequest: (report: RequestReport) => void,
  onSwitch: (change: ModelSwitch) => void,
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

      onSwitch({ fromModel: model, toModel: reserveModel, reason: error.code });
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

function bothFailed(error: unknown): unknown {
  if (!(error instanceof LlmError)) return error;

  const { code, message, cause } = error;
  return new LlmError(code, `Не спрацювала ні основна модель, ні запасна. ${message}`, { cause });
}

/** Google counts rate limits for each model, so another one may still have room. */
const UNAVAILABLE: readonly BreakdownErrorCode[] = ["overloaded", "timeout", "rate_limited"];

function isUnavailable(error: unknown): error is LlmError {
  return error instanceof LlmError && UNAVAILABLE.includes(error.code);
}

/** Lost words go first: a flagged shot can be fixed by hand, but a lost line has no shot. */
function isWorse(answer: UsableAnswer, best: UsableAnswer): boolean {
  if (answer.lostWords !== best.lostWords) return answer.lostWords > best.lostWords;
  return answer.problems > best.problems;
}
