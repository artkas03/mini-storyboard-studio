import type { SceneListItem } from "@storyboard/shared";
import { TEXTS } from "../texts.ts";

export interface SceneDay {
  /** The start of the local day. */
  start: number;
  label: string;
  scenes: SceneListItem[];
  /** False while older scenes of the day may still be on the server. */
  isComplete: boolean;
}

/** `scenes` are newest first. */
export function groupByDay(
  scenes: readonly SceneListItem[],
  today: number,
  hasMore: boolean,
): SceneDay[] {
  const days: SceneDay[] = [];

  for (const scene of scenes) {
    const start = new Date(scene.createdAt).setHours(0, 0, 0, 0);
    const day = days.at(-1);

    if (day?.start === start) day.scenes.push(scene);
    else days.push({ start, label: labelOf(start, today), scenes: [scene], isComplete: true });
  }

  const oldest = days.at(-1);
  if (oldest) oldest.isComplete = !hasMore;

  return days;
}

const dayAndMonth = new Intl.DateTimeFormat("uk", { day: "numeric", month: "long" });

function labelOf(start: number, today: number): string {
  const day = new Date(start);
  const now = new Date(today);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();

  const isThisYear = day.getFullYear() === now.getFullYear();
  const date = dayAndMonth.format(day) + (isThisYear ? "" : ` ${day.getFullYear()}`);

  if (start === today) return TEXTS.scenes.today(date);
  return start === yesterday ? TEXTS.scenes.yesterday(date) : date;
}
