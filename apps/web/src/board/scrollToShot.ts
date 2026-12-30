import { scrollBehavior } from "../lib/motion.ts";

export const shotElementId = (shotId: string) => `shot-${shotId}`;

/** Focus moves too, so that the keyboard continues from the shot. */
export function scrollToShot(shotId: string): void {
  const card = document.getElementById(shotElementId(shotId));

  card?.focus({ preventScroll: true });
  card?.scrollIntoView({ block: "start", behavior: scrollBehavior() });
}
