import { useSyncExternalStore } from "react";

const startOfToday = () => new Date().setHours(0, 0, 0, 0);

function subscribe(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;

  const wait = () => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = setTimeout(() => {
      onChange();
      wait();
    }, midnight.getTime() - now.getTime());
  };

  wait();
  // A sleeping computer stops the timer.
  document.addEventListener("visibilitychange", onChange);

  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onChange);
  };
}

/** The start of the current local day; changes at midnight. */
export const useToday = () => useSyncExternalStore(subscribe, startOfToday);
