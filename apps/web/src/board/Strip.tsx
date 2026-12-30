import type { ShotView } from "@storyboard/shared";
import { RotateCw } from "lucide-react";
import type { MouseEvent } from "react";
import { useKeepFocus } from "../lib/useKeepFocus.ts";
import { useShotAction } from "../store/useSceneData.ts";
import { TEXTS } from "../texts.ts";
import { Ruler } from "./Ruler.tsx";
import { StatusIcon } from "./StatusIcon.tsx";
import { scrollToShot } from "./scrollToShot.ts";
import { generateLabel, shotStatus } from "./shotState.ts";
import { percent, stripCells } from "./stripScale.ts";

const FRAME = "mt-2 min-w-0 max-[560px]:mt-3";

export function Strip({ shots }: { shots: readonly ShotView[] }) {
  const { cells, total } = stripCells(shots);

  return (
    <fieldset aria-label={TEXTS.board.strip} className={FRAME}>
      <Ruler total={total} />
      <div className="strip">
        {cells.map(({ shot, start, duration }) => (
          <div
            className="strip-cell"
            key={shot.id}
            style={{ left: percent(start, total), width: percent(duration, total) }}
          >
            <Segment shot={shot} />
            <span aria-hidden className="strip-time">
              {TEXTS.shot.seconds(shot.duration)}
            </span>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

export function StripSkeleton() {
  return (
    <div aria-hidden className={FRAME}>
      <div className="ruler" />
      <div className="strip rounded-md bg-secondary" />
    </div>
  );
}

function Segment({ shot }: { shot: ShotView }) {
  const status = shotStatus(shot);
  const summary = TEXTS.shot.summary(shot.n, shot.duration, TEXTS.status[status]);
  const generate = shot.approvedTakeId === null ? generateLabel(shot) : null;
  const keepFocus = useKeepFocus<HTMLDivElement>((segment) => segment.querySelector("button"));

  // The second click of a double click on "generate" lands here, because that button is gone.
  const open = ({ detail }: MouseEvent) => {
    if (detail < 2) scrollToShot(shot.id);
  };

  return (
    <div {...keepFocus} className={`strip-segment tone-${status}`}>
      <button
        aria-label={summary}
        className="absolute inset-0 rounded-[5px] -outline-offset-2"
        onClick={open}
        title={summary}
        type="button"
      />
      <span className="strip-number">{shot.n}</span>
      <span className="strip-icon">
        <StatusIcon status={status} />
        {generate && (
          <GenerateButton label={TEXTS.shot.generateLabel(shot.n, generate)} shot={shot} />
        )}
      </span>
    </div>
  );
}

function GenerateButton({ shot, label }: { shot: ShotView; label: string }) {
  const { mutate } = useShotAction(shot.sceneId, shot.id);

  return (
    <button
      aria-label={label}
      className="strip-again -outline-offset-2"
      onClick={() => mutate({ type: "generate", shotId: shot.id })}
      title={label}
      type="button"
    >
      <RotateCw aria-hidden />
    </button>
  );
}
