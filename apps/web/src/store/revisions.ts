/**
 * Counts what arrived about each object. Answers and events travel over different
 * connections, so a slow answer may be older than an event that came before it.
 */
const counts = new Map<string, number>();

export const revisionOf = (key: string) => counts.get(key) ?? 0;

export function touch(key: string): void {
  counts.set(key, revisionOf(key) + 1);
}

/** Reads again if something newer arrived during the read. */
export async function readLatest<T>(key: string, read: () => Promise<T>): Promise<T> {
  for (;;) {
    const before = revisionOf(key);
    const data = await read();

    if (revisionOf(key) === before) return data;
  }
}
