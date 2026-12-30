import { DEFAULT_SETTINGS } from "@storyboard/shared";
import { ApiError } from "@google/genai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toLlmError } from "../src/breakdown/gemini.ts";
import { type LlmClient, LlmError, type LlmRequest } from "../src/breakdown/llm.ts";
import { type RequestReport, runBreakdown } from "../src/breakdown/run.ts";
import { SEED_CHARACTERS } from "../src/db/seed.ts";
import { DAILY_REQUESTS, MINUTE_REQUESTS, quotaErrorBody } from "./fixtures/quotaError.ts";
import { ROOFTOP_SCENE, toAnswer, validShots } from "./fixtures/rooftop.ts";

afterEach(() => {
  vi.useRealTimers();
});

const good = toAnswer(validShots());
const flawed = () => {
  const shots = validShots();
  shots[2]!.duration = 8;
  return toAnswer(shots);
};
const twoMistakes = () => {
  const shots = validShots();
  shots[2]!.duration = 8;
  shots[3]!.duration = 9;
  return toAnswer(shots);
};
const failure = (code: LlmError["code"]) =>
  new LlmError(code, `${code} message`, { cause: "for the log" });

async function run(replies: (string | Error)[], reserveModel: string | null = "reserve") {
  const requests: LlmRequest[] = [];
  const reports: RequestReport[] = [];
  const llm: LlmClient = {
    async generate(request) {
      requests.push(request);
      const reply = replies[requests.length - 1];
      if (reply === undefined) throw new Error("Unexpected LLM request");
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  const context = {
    sourceText: ROOFTOP_SCENE,
    characters: SEED_CHARACTERS,
    settings: DEFAULT_SETTINGS,
    model: "main",
    reserveModel,
  };

  const { signal } = new AbortController();
  const outcome = await runBreakdown(llm, context, signal, (report) => reports.push(report)).then(
    (result) => ({ result, error: null }),
    (error: unknown) => ({ result: null, error }),
  );
  return { ...outcome, requests, reports, models: requests.map((request) => request.model) };
}

describe("reserve model", () => {
  it.each(["overloaded", "timeout", "rate_limited"] as const)(
    "repeats the same request when the main one is %s",
    async (code) => {
      const { result, requests, reports, models } = await run([failure(code), good]);

      expect(models).toEqual(["main", "reserve"]);
      expect(requests[1]!.messages).toEqual(requests[0]!.messages);
      expect(result).toMatchObject({ model: "reserve", interruption: null });
      expect(reports).toMatchObject([
        { model: "main", attempt: 1, outcome: code },
        { model: "reserve", attempt: 2, outcome: "answered" },
      ]);
    },
  );

  it("takes over after a daily limit, and the log still names that limit", async () => {
    const message = quotaErrorBody([DAILY_REQUESTS, MINUTE_REQUESTS]);
    const dailyLimit = toLlmError(new ApiError({ status: 429, message }), "main");
    const { result, reports } = await run([dailyLimit, good]);

    expect(result?.model).toBe("reserve");
    expect(reports[0]).toMatchObject({
      outcome: "rate_limited",
      reason: `Gemini answered with status 429 (${DAILY_REQUESTS}, ${MINUTE_REQUESTS})`,
    });
    expect(reports[1]).not.toHaveProperty("reason");
  });

  it("is not used when the main one answers, even with mistakes", async () => {
    const { result, models } = await run([flawed(), good]);
    expect(models).toEqual(["main", "main"]);
    expect(result?.model).toBe("main");
  });

  it.each(["invalid_key", "network", "blocked"] as const)(
    "is not used after %s",
    async (code) => {
      const { error, models } = await run([failure(code)]);
      expect(models).toEqual(["main"]);
      expect(error).toMatchObject({ code });
    },
  );

  it.each(["overloaded", "rate_limited"] as const)(
    "changes nothing on %s when it is not set",
    async (code) => {
      const { error, models } = await run([failure(code)], null);
      expect(models).toEqual(["main"]);
      expect(error).toMatchObject({ code, message: `${code} message` });
    },
  );

  it("does not use up a correction and stays for the rest of the breakdown", async () => {
    const { models } = await run([failure("timeout"), flawed(), flawed(), flawed()]);
    expect(models).toEqual(["main", "reserve", "reserve", "reserve"]);
  });

  it("takes over a correction, and the result names the model of the kept answer", async () => {
    const better = await run([flawed(), failure("overloaded"), good]);
    expect(better.models).toEqual(["main", "main", "reserve"]);
    expect(better.requests[2]!.messages).toEqual(better.requests[1]!.messages);
    expect(better.result?.model).toBe("reserve");

    const worse = await run([flawed(), failure("overloaded"), "not json", "not json"]);
    expect(worse.result?.model).toBe("main");
  });

  it("does not claim a kept answer of the main one when its own is worse", async () => {
    const { result, models } = await run([
      flawed(),
      failure("overloaded"),
      twoMistakes(),
      twoMistakes(),
    ]);
    expect(models).toEqual(["main", "main", "reserve", "reserve"]);
    expect(result).toMatchObject({ model: "main", answer: { problems: 1 } });
  });

  it("is not repeated when it fails on a later correction", async () => {
    const { result, models } = await run([failure("timeout"), flawed(), failure("overloaded")]);
    expect(models).toEqual(["main", "reserve", "reserve"]);
    expect(result).toMatchObject({ model: "reserve", interruption: { code: "overloaded" } });
  });

  it("is tried once: its own failure ends the breakdown", async () => {
    const { error, models } = await run([failure("timeout"), failure("rate_limited")]);
    expect(models).toEqual(["main", "reserve"]);
    expect(error).toMatchObject({
      code: "rate_limited",
      message: "Не спрацювала ні основна модель, ні запасна. rate_limited message",
      cause: "for the log",
    });
  });

  it("is not started when the time for the whole breakdown is over", async () => {
    vi.useFakeTimers();
    const generate = vi.fn<LlmClient["generate"]>(
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(failure("timeout")));
        }),
    );
    const context = {
      sourceText: ROOFTOP_SCENE,
      characters: SEED_CHARACTERS,
      settings: DEFAULT_SETTINGS,
      model: "main",
      reserveModel: "reserve",
    };
    const result = runBreakdown({ generate }, context, new AbortController().signal, () => {}).catch(
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(300_000);

    expect(await result).toMatchObject({ code: "timeout" });
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
