import type { ShotView, Take } from "@storyboard/shared";
import { type KeyboardEvent, useState } from "react";
import { TEXTS } from "../texts.ts";
import { DialogContent } from "../ui/dialog.tsx";
import { ApproveButton } from "./ApproveButton.tsx";
import { canApprove, doneTakes, isStale, pictureUrl, takeNumber } from "./shotState.ts";
import { TakePicture } from "./TakePicture.tsx";
import { TakePrompt } from "./TakePrompt.tsx";
import { TakeThumbs } from "./TakeThumbs.tsx";
import { usePicture } from "./usePicture.ts";
import { useZoom } from "./useZoom.ts";

interface PictureDialogProps {
  shot: ShotView;
  /** The take that the card shows. */
  shown: Take;
  onPick: (take: Take) => void;
  /** Left out where an approval would be lost at once. */
  onApprove?: (take: Take) => void;
}

/** One take as large as the window allows. Several side by side are in TakesDialog. */
export function PictureDialog({ shot, shown, onPick, onApprove }: PictureDialogProps) {
  // Its own choice: a new take on the card must not replace the picture that is looked at.
  const [openId, setOpenId] = useState(shown.id);
  const takes = doneTakes(shot);
  const take = takes.find(({ id }) => id === openId) ?? shown;
  const picture = usePicture(pictureUrl(take));
  const isApproved = take.id === shot.approvedTakeId;

  const open = (next: Take | undefined) => {
    if (!next) return;
    setOpenId(next.id);
    onPick(next);
  };

  const onKeyDown = ({ key }: KeyboardEvent) => {
    const step = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
    if (step !== 0) open(takes[takes.indexOf(take) + step]);
  };

  return (
    <DialogContent
      // Our pictures are 360x640: a larger window only makes them blurry.
      className="flex h-[calc(100vh-80px)] max-h-[1360px] max-w-[1888px] flex-col self-center"
      onKeyDown={onKeyDown}
      title={TEXTS.shot.title(shot.n)}
    >
      <div className="flex min-h-0 flex-1">
        <Stage shot={shot} take={take} />
        <aside className="flex w-80 shrink-0 flex-col gap-4 border-l p-5">
          <TakeThumbs onPick={open} shot={shot} shownId={take.id} />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <p className="mb-4 text-muted-foreground">{shot.action}</p>
            <TakePrompt shot={shot} take={take} />
          </div>
          <div className="flex h-9 items-center justify-between">
            <span className="font-medium">{TEXTS.take.name(takeNumber(shot, take))}</span>
            {isApproved && (
              <span className="fade-in font-semibold text-approved">{TEXTS.takes.approved}</span>
            )}
            {isStale(take, shot) && !isApproved && (
              <span className="text-muted-foreground">{TEXTS.takes.stale}</span>
            )}
            {onApprove && canApprove(take, shot) && (
              <ApproveButton onApprove={() => onApprove(take)} status={picture.status} />
            )}
          </div>
        </aside>
      </div>
    </DialogContent>
  );
}

function Stage({ shot, take }: { shot: ShotView; take: Take }) {
  const picture = usePicture(pictureUrl(take));
  const { isZoomed, toggle, stageProps, style } = useZoom(take.id);

  return (
    <div
      {...stageProps}
      className="relative min-w-0 flex-1 touch-none overflow-hidden rounded-bl-[11px] bg-background select-none"
      onDragStart={(event) => event.preventDefault()}
    >
      <div className="absolute inset-0" style={style}>
        <TakePicture
          className={isZoomed ? "!cursor-grab active:!cursor-grabbing" : "!cursor-zoom-in"}
          isPressed={isZoomed}
          isStale={isStale(take, shot)}
          isWhole
          label={TEXTS.shot.zoom}
          onClick={toggle}
          picture={picture}
        />
      </div>
    </div>
  );
}
