import type { ShotView, Take } from "@storyboard/shared";
import { Check } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { doneTakes, isStale, pictureUrl, takeNumber, takesInCard } from "./shotState.ts";
import { TakeImage } from "./TakeImage.tsx";

interface TakeThumbsProps {
  shot: ShotView;
  shownId: string | undefined;
  onPick: (take: Take) => void;
  /** With it only the tiles that fit are here, and the last one opens all takes. */
  onShowAll?: () => void;
}

export function TakeThumbs({ shot, shownId, onPick, onShowAll }: TakeThumbsProps) {
  const all = doneTakes(shot);
  const takes = onShowAll ? takesInCard(shot, shownId) : all;
  const hidden = all.length - takes.length;

  return (
    <div className={cn("flex h-14 shrink-0 gap-1", !onShowAll && "overflow-x-auto")}>
      {takes.length === 0 && (
        <span
          aria-label={TEXTS.shot.noTakes}
          className="h-14 w-8 rounded border border-dashed border-input"
          role="img"
          title={TEXTS.shot.noTakes}
        />
      )}
      {takes.map((take) => (
        <Thumb
          isApproved={take.id === shot.approvedTakeId}
          isShown={take.id === shownId}
          isStale={isStale(take, shot)}
          key={take.id}
          number={takeNumber(shot, take)}
          onPick={() => onPick(take)}
          url={pictureUrl(take)}
        />
      ))}
      {hidden > 0 && (
        <button
          aria-label={TEXTS.takes.all(hidden)}
          className="mono h-14 w-8 shrink-0 rounded border border-input text-xs text-muted-foreground transition-colors -outline-offset-2 hover:bg-accent hover:text-foreground"
          onClick={onShowAll}
          title={TEXTS.takes.all(hidden)}
          type="button"
        >
          +{hidden}
        </button>
      )}
    </div>
  );
}

interface ThumbProps {
  number: number;
  url: string | null;
  isShown: boolean;
  isStale: boolean;
  isApproved: boolean;
  onPick: () => void;
}

function Thumb({ number, url, isShown, isStale: stale, isApproved, onPick }: ThumbProps) {
  const label = takeLabel(number, { stale, isApproved });

  return (
    <button
      aria-label={label}
      aria-pressed={isShown}
      className={cn(
        "relative h-14 w-8 shrink-0 overflow-hidden rounded border -outline-offset-2 transition-colors",
        isShown ? "border-2 border-foreground" : "border-input",
      )}
      onClick={onPick}
      title={label}
      type="button"
    >
      {url && <TakeImage className={cn(stale && "opacity-45 grayscale")} url={url} />}
      {isApproved && (
        <span className="check-in absolute right-0 bottom-0 grid size-4 place-items-center bg-approved text-background">
          <Check aria-hidden className="size-3 stroke-3" />
        </span>
      )}
    </button>
  );
}

export function takeLabel(
  number: number,
  { stale, isApproved }: { stale: boolean; isApproved: boolean },
): string {
  const name = TEXTS.take.name(number);
  if (stale) return `${name}, ${TEXTS.take.stale}`;

  return isApproved ? `${name}, ${TEXTS.take.approved}` : name;
}
