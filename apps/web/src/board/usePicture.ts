import { useSyncExternalStore } from "react";

export type PictureStatus = "loading" | "loaded" | "failed";

interface PictureState {
  status: PictureStatus;
  /** Grows with every reload, so that all frames ask for the picture again. */
  attempt: number;
}

export interface Picture extends PictureState {
  url: string | null;
  finish: (status: PictureStatus) => void;
  reload: () => void;
}

const UNSEEN: PictureState = { status: "loading", attempt: 0 };

/** One state per address: a picture is the same on its card, thumbnail, dialog and in the cut. */
const states = new Map<string, PictureState>();
const listeners = new Set<() => void>();

const stateOf = (url: string | null) => (url === null ? undefined : states.get(url)) ?? UNSEEN;

export const isLoaded = (url: string) => stateOf(url).status === "loaded";

function change(url: string | null, state: PictureState): void {
  if (url === null || stateOf(url).status === state.status) return;

  states.set(url, state);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePicture(url: string | null): Picture {
  const { status, attempt } = useSyncExternalStore(subscribe, () => stateOf(url));

  return {
    url,
    status,
    attempt,
    finish: (result) => change(url, { status: result, attempt }),
    reload: () => change(url, { status: "loading", attempt: attempt + 1 }),
  };
}

/** Which of the pictures are loaded, in the same order. */
export function useLoaded(urls: readonly (string | null)[]): boolean[] {
  // A string, because a snapshot has to be equal to itself until something changes.
  const flags = useSyncExternalStore(subscribe, () =>
    urls.map((url) => (url !== null && isLoaded(url) ? "1" : "0")).join(""),
  );

  return Array.from(flags, (flag) => flag === "1");
}
