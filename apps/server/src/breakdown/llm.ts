import type { BreakdownErrorCode } from "@storyboard/shared";

export interface LlmMessage {
  role: "user" | "model";
  text: string;
}

export interface LlmRequest {
  model: string;
  system: string;
  messages: LlmMessage[];
  jsonSchema: unknown;
  signal: AbortSignal;
  /** Called when the provider has answered, also when the answer is then refused. */
  onDetails?: (details: LlmAnswerDetails) => void;
}

export interface LlmAnswerDetails {
  finishReason?: string;
  inputTokens?: number;
  outputTokens?: number;
  thinkingTokens?: number;
}

export interface LlmClient {
  generate(request: LlmRequest): Promise<string>;
}

/**
 * The request itself failed, so there is no answer to correct. It does not use up a
 * correction attempt. `message` is shown to the user.
 */
export class LlmError extends Error {
  constructor(
    readonly code: BreakdownErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
