import type { ShotView } from "@storyboard/shared";
import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { Wires } from "../ui/Wires.tsx";
import { ApprovedCount } from "./ApprovedCount.tsx";
import { scrollToShot } from "./scrollToShot.ts";
import { pictureUrl, shotStatus } from "./shotState.ts";
import { TakeImage } from "./TakeImage.tsx";

/** The approved frames in order: what the scene looks like so far. */
export function CutCard({ shots }: { shots: readonly ShotView[] }) {
  const approved = shots.filter((shot) => shot.approvedTakeId).length;
  const isComplete = approved === shots.length;

  return (
    <section
      aria-label={TEXTS.board.cut}
      className={cn("node", isComplete && "border-approved")}
    >
      <Wires to={false} />
      <header className="node-title pr-4">
        <h2 className="mr-auto text-sm font-semibold">{TEXTS.board.cut}</h2>
        <ApprovedCount approved={approved} total={shots.length} />
      </header>
      <div className="node-body overflow-y-auto p-4">
        <div className="grid grid-cols-7 gap-1.5">
          {shots.map((shot) => (
            <Frame key={shot.id} shot={shot} />
          ))}
        </div>
      </div>
    </section>
  );
}

function Frame({ shot }: { shot: ShotView }) {
  const take = shot.takes.find(({ id }) => id === shot.approvedTakeId);
  const url = take ? pictureUrl(take) : null;
  const label = TEXTS.shot.summary(shot.n, shot.duration, TEXTS.status[shotStatus(shot)]);

  return (
    <button
      aria-label={label}
      className={cn(
        "mono relative grid aspect-[9/16] place-items-center overflow-hidden rounded border text-xs font-medium text-muted-foreground transition-colors hover:border-ring",
        take ? "border-approved" : "border-dashed border-input",
      )}
      onClick={() => scrollToShot(shot.id)}
      title={label}
      type="button"
    >
      {shot.n}
      {url && (
        <span className="absolute inset-0">
          <TakeImage url={url} />
        </span>
      )}
    </button>
  );
}
