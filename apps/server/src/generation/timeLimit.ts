import { GenerationError } from "./generator.ts";

const TOO_LONG = "Генерація тривала надто довго, тому її зупинено. Запустіть ще раз.";

export interface TimeLimit {
  timeoutMs: number;
  /** Asks the work to stop, but still waits for it. */
  cancelled: AbortSignal;
  /** Stops waiting, whatever the work does. */
  abandoned: AbortSignal;
}

/** Ends in time even if the work ignores its signal; a result after that goes nowhere. */
export async function runInTime<T>(
  work: (signal: AbortSignal) => Promise<T>,
  { timeoutMs, cancelled, abandoned }: TimeLimit,
): Promise<T> {
  // Not AbortSignal.timeout: inside AbortSignal.any, Node 20 may garbage-collect it unfired.
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new GenerationError(TOO_LONG)), timeoutMs);

  try {
    return await Promise.race([
      work(AbortSignal.any([cancelled, deadline.signal])),
      rejectOnAbort(deadline.signal),
      rejectOnAbort(abandoned),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}
