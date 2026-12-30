import type { SceneListItem } from "@storyboard/shared";
import { useEffect, useState } from "react";
import { insertScene } from "../store/sceneList.ts";

/** As long as the .fade-out animation. */
const LEAVE_MS = 140;

interface Motion {
  scenes: readonly SceneListItem[];
  entering: string | null;
  leaving: SceneListItem | null;
}

/** Fades a single row in or out. Rows that come or go together just appear or disappear. */
export function useRowMotion(scenes: readonly SceneListItem[]) {
  const [motion, setMotion] = useState<Motion>({ scenes, entering: null, leaving: null });
  if (motion.scenes !== scenes) setMotion(nextMotion(motion, scenes));

  const { entering, leaving } = motion;
  useEffect(() => {
    if (!leaving) return;

    const timer = setTimeout(() => setMotion((m) => ({ ...m, leaving: null })), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  return {
    rows: leaving ? insertScene(scenes, leaving) : scenes,
    entering,
    leaving: leaving?.id ?? null,
  };
}

function nextMotion(before: Motion, scenes: readonly SceneListItem[]): Motion {
  const came = missingIn(before.scenes, scenes);
  const gone = missingIn(scenes, before.scenes);
  const leaving = gone[0] ?? before.leaving;
  const isBack = scenes.some(({ id }) => id === leaving?.id);

  return {
    scenes,
    entering: came.length > 0 ? onlyOne(came)?.id ?? null : before.entering,
    leaving: gone.length > 1 || isBack ? null : leaving,
  };
}

const onlyOne = <T>(items: readonly T[]) => (items.length === 1 ? items[0] : undefined);

function missingIn(scenes: readonly SceneListItem[], among: readonly SceneListItem[]) {
  const ids = new Set(scenes.map(({ id }) => id));
  return among.filter(({ id }) => !ids.has(id));
}
