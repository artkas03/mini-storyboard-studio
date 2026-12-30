import { useMeasured } from "../lib/useMeasured.ts";
import { TEXTS } from "../texts.ts";
import { percent, rulerTicks } from "./stripScale.ts";

/** Shows that the width of a segment is its duration. */
export function Ruler({ total }: { total: number }) {
  const { ref, size } = useMeasured("offsetWidth");

  return (
    <div aria-hidden className="ruler" ref={ref}>
      {rulerTicks(total, size).map(({ second, isLong, hasLabel }) => (
        <span
          className={isLong ? "ruler-tick ruler-tick-long" : "ruler-tick"}
          key={second}
          style={{ left: percent(second, total) }}
        >
          {hasLabel && (
            <span className="ruler-label">{second === 0 ? TEXTS.shot.seconds(0) : second}</span>
          )}
        </span>
      ))}
    </div>
  );
}
