import type { BreakdownErrorCode } from "@storyboard/shared";
import { ApiError, FinishReason, type GenerateContentResponse, GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { timedOut, withDeadline } from "./deadline.ts";
import { type LlmAnswerDetails, type LlmClient, LlmError } from "./llm.ts";

// Covers the retries as well. A good answer was measured at 25 seconds, and an overloaded
// model may never answer, so waiting longer only delays the reserve model.
const TIMEOUT_MS = 90_000;
const KEY_URL = "https://aistudio.google.com/apikey";

const BLOCKED: readonly (FinishReason | undefined)[] = [
  FinishReason.SAFETY,
  FinishReason.RECITATION,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
];

export function createGeminiClient(apiKey: string | null): LlmClient {
  if (!apiKey) {
    return {
      generate: async () => {
        throw missingKeyError();
      },
    };
  }

  const ai = new GoogleGenAI({ apiKey });
  return {
    generate: ({ model, system, messages, jsonSchema, signal, onDetails }) =>
      withDeadline(signal, TIMEOUT_MS, async (deadline) => {
        try {
          const response = await ai.models.generateContent({
            model,
            contents: messages.map(({ role, text }) => ({ role, parts: [{ text }] })),
            config: {
              systemInstruction: system,
              responseMimeType: "application/json",
              responseJsonSchema: jsonSchema,
              // Not httpOptions.timeout: that one limits each attempt, and a timeout is retried.
              abortSignal: deadline,
              httpOptions: {
                // Only short overloads are retried. Everything else is shown to the user at once.
                retryOptions: { attempts: 3, initialDelay: 2, httpStatusCodes: [503] },
              },
            },
          });

          onDetails?.(readDetails(response));
          return readText(response);
        } catch (error) {
          throw timedOut(deadline) ? timeoutError() : toLlmError(error, model);
        }
      }),
  };
}

function readDetails({ candidates, usageMetadata }: GenerateContentResponse): LlmAnswerDetails {
  return {
    finishReason: candidates?.[0]?.finishReason,
    inputTokens: usageMetadata?.promptTokenCount,
    outputTokens: usageMetadata?.candidatesTokenCount,
    thinkingTokens: usageMetadata?.thoughtsTokenCount,
  };
}

function readText(response: GenerateContentResponse): string {
  const promptBlock = response.promptFeedback?.blockReason;
  const finishReason = response.candidates?.[0]?.finishReason;

  if (promptBlock || BLOCKED.includes(finishReason)) {
    throw new LlmError(
      "blocked",
      "Gemini відмовився обробляти цю сцену. Змініть текст і спробуйте ще раз.",
      { cause: new Error(`Blocked by Gemini: ${promptBlock ?? finishReason}`) },
    );
  }

  return response.text ?? "";
}

export function missingKeyError(): LlmError {
  return new LlmError(
    "missing_key",
    `Не задано ключ Gemini. Додайте GEMINI_API_KEY у файл .env (${KEY_URL}) і перезапустіть застосунок.`,
  );
}

function timeoutError(): LlmError {
  return new LlmError(
    "timeout",
    "Gemini не встиг відповісти. Спробуйте ще раз або змініть модель у налаштуваннях.",
  );
}

export function toLlmError(error: unknown, model: string): LlmError {
  if (error instanceof LlmError) return error;
  const [code, message] = describe(error, model);
  return new LlmError(code, message, { cause: new Error(summarize(error)) });
}

/** For the log. The original text is left out: it may quote the scene or the key. */
function summarize(error: unknown): string {
  if (error instanceof ApiError) {
    const limits = readQuotaIds(error).join(", ");
    return `Gemini answered with status ${error.status}${limits && ` (${limits})`}`;
  }

  const reason = error instanceof Error ? error.cause : undefined;
  const code = reason instanceof Error && "code" in reason ? reason.code : "unknown reason";
  return `No answer from Gemini: ${code}`;
}

/** The SDK puts the whole error body into the message as JSON. An unreadable entry becomes empty. */
const quotaErrorSchema = z.object({
  error: z.object({
    details: z.array(
      z
        .object({
          violations: z.array(
            // Letters, digits and hyphens only, so nothing else from the body gets into the log.
            z.object({ quotaId: z.string().regex(/^[\w-]+$/) }).nullable().catch(null),
          ),
        })
        .catch({ violations: [] }),
    ),
  }),
});

/** Names of the limits that were reached, such as "GenerateRequestsPerDayPerProjectPerModel-FreeTier". */
function readQuotaIds({ message }: ApiError): string[] {
  try {
    const { error } = quotaErrorSchema.parse(JSON.parse(message));
    return error.details
      .flatMap(({ violations }) => violations)
      .flatMap((violation) => violation?.quotaId ?? []);
  } catch {
    return [];
  }
}

function describe(error: unknown, model: string): [BreakdownErrorCode, string] {
  if (!(error instanceof ApiError)) {
    return ["network", "Не вдалося зв'язатися з Gemini. Перевірте інтернет і спробуйте ще раз."];
  }

  const { status, message } = error;

  // An invalid key may come as 400, so the text is checked as well.
  if (status === 401 || status === 403 || /api[ _]key/i.test(message)) {
    return [
      "invalid_key",
      `Gemini не прийняв ключ. Перевірте GEMINI_API_KEY у файлі .env (${KEY_URL}) і перезапустіть застосунок.`,
    ];
  }
  if (status === 404) {
    return [
      "model_not_found",
      `Модель «${model}» не знайдено. Виберіть іншу модель у налаштуваннях.`,
    ];
  }
  if (status === 429 && readQuotaIds(error).some((id) => id.includes("PerDay"))) {
    return [
      "rate_limited",
      `Денний ліміт запитів до моделі «${model}» вичерпано. Виберіть іншу модель у налаштуваннях або спробуйте завтра.`,
    ];
  }
  if (status === 429) {
    return [
      "rate_limited",
      "Вичерпано ліміт запитів до Gemini. Зачекайте трохи і спробуйте ще раз.",
    ];
  }
  if (status >= 500) {
    return [
      "overloaded",
      "Gemini зараз перевантажений або недоступний. Спробуйте ще раз за хвилину.",
    ];
  }
  return [
    "request_rejected",
    `Gemini відхилив запит (код ${status}). Виберіть іншу модель у налаштуваннях і спробуйте ще раз.`,
  ];
}
