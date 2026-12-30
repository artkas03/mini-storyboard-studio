import { useSyncExternalStore } from "react";

let message = "";
const listeners = new Set<() => void>();

/** Says a phrase to screen readers. */
export function announce(text: string): void {
  // A repeated phrase is read again only if the text differs.
  message = text === message ? `${text}\u00a0` : text;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Must stay mounted: a live region that appears together with its text is often not read. */
export function Announcer() {
  const text = useSyncExternalStore(subscribe, () => message);

  return (
    <p aria-live="polite" className="sr-only">
      {text}
    </p>
  );
}
