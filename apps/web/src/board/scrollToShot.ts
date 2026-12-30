import { scrollBehavior } from "../lib/motion.ts";

export const shotElementId = (shotId: string) => `shot-${shotId}`;

export function scrollToShot(shotId: string): void {
  const card = document.getElementById(shotElementId(shotId));

  card?.focus({ preventScroll: true });
  card?.scrollIntoView({ block: "start", behavior: scrollBehavior() });
}
