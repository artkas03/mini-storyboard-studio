import { GoogleGenAI } from "@google/genai";
import { timedOut, withDeadline } from "./deadline.ts";
import { missingKeyError, toLlmError } from "./gemini.ts";
import { LlmError } from "./llm.ts";

const TIMEOUT_MS = 10_000;

/** Anything else can only be a typo, and could change the address of the request. */
const MODEL_NAME = /^(?:models\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*$/i;

/**
 * Resolves when the model exists and can generate. Rejects with an LlmError:
 * `model_not_found` is about the name, any other code means it could not be checked.
 */
export type CheckModel = (name: string, signal: AbortSignal) => Promise<void>;

/** Asks Google for the description of a model, which is free, unlike a generation. */
export function createModelCheck(apiKey: string | null): CheckModel {
  if (!apiKey) {
    return async () => {
      throw missingKeyError();
    };
  }

  const ai = new GoogleGenAI({ apiKey });
  return (name, signal) =>
    withDeadline(signal, TIMEOUT_MS, async (deadline) => {
      if (!MODEL_NAME.test(name)) throw notFound(name);

      const model = await ai.models
        .get({ model: name, config: { abortSignal: deadline } })
        .catch((error: unknown) => {
          throw timedOut(deadline) ? tooSlow() : explain(error, name);
        });

      if (!model.supportedActions?.includes("generateContent")) throw cannotGenerate(name);
    });
}

function explain(error: unknown, name: string): LlmError {
  const reason = toLlmError(error, name);
  return reason.code === "model_not_found" ? notFound(name) : reason;
}

function notFound(name: string): LlmError {
  return new LlmError(
    "model_not_found",
    `Модель «${name}» не знайдено. Перевірте назву: вона має бути такою, як у документації Gemini.`,
  );
}

function cannotGenerate(name: string): LlmError {
  return new LlmError(
    "model_not_found",
    `Модель «${name}» не підходить для розбиття сцени. Вкажіть модель Gemini, яка генерує текст.`,
  );
}

function tooSlow(): LlmError {
  return new LlmError(
    "timeout",
    "Google не встиг відповісти, тому модель не перевірено. Спробуйте ще раз.",
  );
}
