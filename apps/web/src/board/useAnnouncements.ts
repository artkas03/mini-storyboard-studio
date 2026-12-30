import type { ShotView } from "@storyboard/shared";
import { useEffect, useRef } from "react";
import { announce } from "../lib/announce.tsx";
import { TEXTS } from "../texts.ts";
import { type ShotStatus, shotStatus } from "./shotState.ts";

/** Queue moves are too frequent to be read aloud. */
const SPOKEN: readonly ShotStatus[] = ["ready", "error", "fix", "approved"];

export function useAnnouncements(shots: readonly ShotView[]): void {
  const previous = useRef<Map<string, ShotStatus> | null>(null);

  useEffect(() => {
    const current = new Map(shots.map((shot) => [shot.id, shotStatus(shot)]));
    const before = previous.current;
    previous.current = current;
    if (!before) return;

    const changed = shots.filter((shot) => {
      const status = shotStatus(shot);
      return status !== before.get(shot.id) && SPOKEN.includes(status);
    });
    if (changed.length === 0) return;

    const approved = shots.filter((shot) => shot.approvedTakeId !== null).length;
    const phrases = changed.map((shot) =>
      TEXTS.shot.announcement(shot.n, TEXTS.status[shotStatus(shot)]),
    );
    announce([...phrases, TEXTS.progress(approved, shots.length)].join(". "));
  }, [shots]);
}
