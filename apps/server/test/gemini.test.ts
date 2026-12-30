import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGeminiClient } from "../src/breakdown/gemini.ts";
import { LlmError, type LlmRequest } from "../src/breakdown/llm.ts";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const failure = (status: number) => json({ error: { code: status, message: "refused" } }, status);

function ask(onDetails?: LlmRequest["onDetails"]) {
  const { signal } = new AbortController();
  const request = { model: "m", system: "", messages: [], jsonSchema: {}, signal, onDetails };
  return createGeminiClient("test-key")
    .generate({ ...request, messages: [{ role: "user", text: "Scene" }] })
    .catch((error: unknown) => error);
}

/** Never answers; rejects like the real fetch when its signal is aborted. */
const hang: typeof fetch = (_url, init) =>
  new Promise((_resolve, reject) => {
    const fail = () => reject(new DOMException("This operation was aborted", "AbortError"));
    if (init?.signal?.aborted) fail();
    init?.signal?.addEventListener("abort", fail);
  });

describe("Gemini client", () => {
  it.each([
    [429, 1],
    [500, 1],
    [503, 3],
  ])("status %s makes %s requests", async (status, requests) => {
    fetchMock.mockImplementation(async () => failure(status));
    const result = ask();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await result).toBeInstanceOf(LlmError);
    expect(fetchMock).toHaveBeenCalledTimes(requests);
  });

  it("logs the status but not the text of an error from Google", async () => {
    fetchMock.mockImplementation(async () =>
      json({ error: { code: 400, message: "API key test-key is not valid. Scene" } }, 400),
    );
    const error = (await ask()) as LlmError;

    expect(error).toMatchObject({
      code: "invalid_key",
      cause: { message: "Gemini answered with status 400" },
    });
    expect(`${error.stack}${(error.cause as Error).stack}`).not.toMatch(/test-key|Scene/);
  });

  it("logs the system code of a network failure and does not repeat the request", async () => {
    const cause = Object.assign(new Error("connect 127.0.0.1"), { code: "ECONNREFUSED" });
    fetchMock.mockImplementation(async () => {
      throw new TypeError("fetch failed", { cause });
    });

    const result = ask();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await result).toMatchObject({
      code: "network",
      cause: { message: "No answer from Gemini: ECONNREFUSED" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns the answer after a short overload", async () => {
    fetchMock.mockImplementationOnce(async () => failure(503));
    fetchMock.mockImplementationOnce(async () =>
      json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "{}" }] } }] }),
    );
    const result = ask();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await result).toBe("{}");
  });

  it.each([
    ["a cut off answer", "MAX_TOKENS", '{"shots": ['],
    ["a refused answer", "SAFETY", undefined],
  ])("tells the finish reason and tokens of %s", async (_what, finishReason, text) => {
    const content = { parts: text ? [{ text }] : [] };
    fetchMock.mockImplementation(async () =>
      json({
        candidates: [{ finishReason, content }],
        usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 5, thoughtsTokenCount: 3 },
      }),
    );
    const onDetails = vi.fn();
    await ask(onDetails);

    expect(onDetails.mock.calls).toEqual([
      [{ finishReason, inputTokens: 9, outputTokens: 5, thinkingTokens: 3 }],
    ]);
  });

  it("stops waiting after 90 seconds, does not retry and does not blame the internet", async () => {
    fetchMock.mockImplementation(hang);
    const settled = vi.fn();
    const result = ask().then((error) => {
      settled();
      return error;
    });

    await vi.advanceTimersByTimeAsync(89_000);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(11_000);
    expect(settled).toHaveBeenCalled();

    expect(await result).toMatchObject({
      code: "timeout",
      message: expect.stringContaining("не встиг відповісти"),
    });
    expect(fetchMock.mock.calls.length).toBe(1);
  });

  it("counts overload retries towards the same 90 seconds", async () => {
    fetchMock.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(() => resolve(failure(503)), 80_000)),
    );
    fetchMock.mockImplementation(hang);
    const settled = vi.fn();
    const result = ask().then((error) => {
      settled();
      return error;
    });

    await vi.advanceTimersByTimeAsync(100_000);
    expect(settled).toHaveBeenCalled();
    expect(await result).toMatchObject({
      code: "timeout",
      message: expect.stringContaining("не встиг відповісти"),
    });
  });

  it.each([
    ["the prompt", { promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }],
    ["the answer", { candidates: [{ finishReason: "SAFETY" }] }],
  ])("reports a block of %s as a refusal, with the reason for the log", async (_what, body) => {
    fetchMock.mockImplementation(async () => json(body));
    const error = await ask();

    expect(error).toBeInstanceOf(LlmError);
    expect(error).toMatchObject({
      code: "blocked",
      message: expect.stringContaining("відмовився"),
      cause: { message: expect.stringMatching(/PROHIBITED_CONTENT|SAFETY/) },
    });
  });
});
