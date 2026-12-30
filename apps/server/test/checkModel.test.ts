import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModelCheck } from "../src/breakdown/checkModel.ts";
import { LlmError } from "../src/breakdown/llm.ts";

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

const reply = (body: unknown, status = 200) =>
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
const refuse = (status: number, message = "Secret detail") =>
  reply({ error: { code: status, message } }, status);

/** Resolves to the error, or to null when the model is accepted. */
const check = (name: string, signal = new AbortController().signal, key: string | null = "test-key") =>
  createModelCheck(key)(name, signal).then(
    () => null,
    (error: unknown) => {
      expect(error).toBeInstanceOf(LlmError);
      return error as LlmError;
    },
  );

/** Never answers; rejects like the real fetch when its signal is aborted. */
const hang: typeof fetch = (_url, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () =>
      reject(new DOMException("This operation was aborted", "AbortError")),
    );
  });

describe("checking a model", () => {
  it.each(["gemini-3.8-flash", "models/gemini-3.8-flash"])(
    "accepts %s with one free request and keeps the key out of the address",
    async (name) => {
      reply({ name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] });

      expect(await check(name)).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(init?.method).toBe("GET");
      expect(String(url)).toMatch(/\/models\/gemini-3\.8-flash$/);
    },
  );

  it.each([{ supportedGenerationMethods: ["embedContent"] }, {}])(
    "refuses a model that cannot generate text: %j",
    async (model) => {
      reply({ name: "models/m", ...model });
      expect(await check("m")).toMatchObject({
        code: "model_not_found",
        message: expect.stringContaining("не підходить для розбиття"),
      });
    },
  );

  it("refuses an unknown model", async () => {
    refuse(404);
    expect(await check("gemini-typo")).toMatchObject({
      code: "model_not_found",
      message: expect.stringContaining("«gemini-typo» не знайдено"),
    });
  });

  it.each(["", "gemini 3.8", "../files", "m?key=1", "m/../../files", "m:generateContent"])(
    "refuses %j without a request",
    async (name) => {
      expect(await check(name)).toMatchObject({ code: "model_not_found" });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    [400, "API key test-key not valid", "invalid_key"],
    [400, "User location is not supported", "request_rejected"],
    [403, "Denied", "invalid_key"],
    [429, "Quota", "rate_limited"],
    [503, "Busy", "overloaded"],
  ])("says nothing about the model on %s %s", async (status, text, code) => {
    refuse(status, text);
    const result = await check("m");
    expect(result).toMatchObject({ code });
    const everything = `${result?.stack}${(result?.cause as Error).stack}`;
    expect(everything).not.toContain(text);
    expect(everything).not.toContain("test-key");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("cannot check without a connection", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect(await check("m")).toMatchObject({ code: "network" });
  });

  it("cannot check without a key and makes no request", async () => {
    expect(await check("m", undefined, null)).toMatchObject({
      code: "missing_key",
      message: expect.stringContaining("GEMINI_API_KEY"),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops waiting after 10 seconds", async () => {
    fetchMock.mockImplementation(hang);
    const result = check("m");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toMatchObject({ code: "timeout" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends at once when the caller aborts and leaves no timer", async () => {
    fetchMock.mockImplementation(hang);
    const abort = new AbortController();
    const result = check("m", abort.signal);
    await vi.advanceTimersByTimeAsync(0);
    abort.abort();
    expect(await result).toBeInstanceOf(LlmError);
    expect(vi.getTimerCount()).toBe(0);
  });
});
