/** One scale for the segments and the ruler, so the border of a shot stands at its second. */

const LABEL_GAP_PX = 32;
const SMALL_TICK_GAP_PX = 4;
const LABEL_STEPS = [5, 10, 30];
const CHARACTER_PX = 7.2;

export interface StripCell<T> {
  shot: T;
  start: number;
  duration: number;
}

export interface Tick {
  second: number;
  isLong: boolean;
  hasLabel: boolean;
}

export function stripCells<T extends { duration: number }>(shots: readonly T[]) {
  let total = 0;
  const cells = shots.map((shot): StripCell<T> => {
    // The AI may answer with a negative number; such a shot waits for a correction.
    const duration = Math.max(0, shot.duration);
    const start = total;
    // Without the rounding 0.2 + 0.1 is 0.30000000000000004.
    total = Number((total + duration).toFixed(6));
    return { shot, start, duration };
  });

  return { cells, total };
}

export const percent = (seconds: number, total: number) =>
  `${total > 0 ? (seconds * 100) / total : 0}%`;

export function rulerTicks(total: number, width: number): Tick[] {
  if (total <= 0 || width <= 0) return [];

  const second = width / total;
  const labelStep =
    LABEL_STEPS.find((step) => step * second >= LABEL_GAP_PX) ??
    60 * Math.ceil(LABEL_GAP_PX / (60 * second));
  const longStep = 5 * second >= SMALL_TICK_GAP_PX ? 5 : labelStep;
  const step = second >= SMALL_TICK_GAP_PX ? 1 : longStep;

  return Array.from({ length: Math.floor(total / step) + 1 }, (_, index) => {
    const at = index * step;
    const halfLabel = (String(at).length * CHARACTER_PX) / 2;
    return {
      second: at,
      isLong: at % longStep === 0,
      // Centred on its tick, so the last one may not fit.
      hasLabel: at % labelStep === 0 && (at === 0 || at * second + halfLabel <= width),
    };
  });
}
