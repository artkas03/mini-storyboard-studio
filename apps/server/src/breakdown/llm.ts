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

export class LlmError extends Error {
  constructor(
    readonly code: BreakdownErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
