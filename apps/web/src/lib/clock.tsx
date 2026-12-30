import { useEffect, useState } from "react";

export function formatSeconds(total: number): string {
  const seconds = Math.max(0, Math.floor(total));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Seconds since then. Only for small components: they render every second. */
export function useElapsed(since: string): number {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (now - Date.parse(since)) / 1000;
}

export function Elapsed({ since }: { since: string }) {
  return <span className="mono">{formatSeconds(useElapsed(since))}</span>;
}
