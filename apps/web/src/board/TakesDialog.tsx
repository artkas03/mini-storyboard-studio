import type { ShotView, Take } from "@storyboard/shared";
import { useState } from "react";
import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { DialogContent } from "../ui/dialog.tsx";
import { ApproveButton } from "./ApproveButton.tsx";
import { canApprove, isStale, pictureUrl, takeNumber } from "./shotState.ts";
import { Activity } from "./ShotPicture.tsx";
import { TakePicture } from "./TakePicture.tsx";
import { TakePrompt } from "./TakePrompt.tsx";
import { takeLabel } from "./TakeThumbs.tsx";
import { usePicture } from "./usePicture.ts";

interface TakesDialogProps {
  shot: ShotView;
  shown: Take | undefined;
  onPick: (take: Take) => void;
  onApprove: (take: Take) => void;
}

export function TakesDialog({ shot, shown, onPick, onApprove }: TakesDialogProps) {
  const { takes } = shot;
  // Any take can be read about here, but only a finished one can be shown on the card.
  const [readId, setReadId] = useState<string | null>(null);
  const read = takes.find(({ id }) => id === readId) ?? shown ?? takes.at(-1);
  const width = Math.max(520, takes.length * 232 + 56);

  return (
    <DialogContent style={{ maxWidth: width }} title={TEXTS.takes.title(shot.n)}>
      <div className="px-5 pt-4 pb-5">
        <p className="mb-4 text-muted-foreground">{shot.action}</p>
        <div className="flex gap-4 overflow-x-auto p-1 pb-3">
          {takes.map((take) => (
            <TakeColumn
              isShown={take.id === read?.id}
              key={take.id}
              onApprove={() => onApprove(take)}
              onPick={() => {
                setReadId(take.id);
                if (take.status === "done") onPick(take);
              }}
              shot={shot}
              take={take}
            />
          ))}
        </div>
        {read && (
          <div className="mt-1 px-1">
            <TakePrompt shot={shot} take={read} />
          </div>
        )}
      </div>
    </DialogContent>
  );
}

interface TakeColumnProps {
  shot: ShotView;
  take: Take;
  isShown: boolean;
  onPick: () => void;
  onApprove: () => void;
}

function TakeColumn({ shot, take, isShown, onPick, onApprove }: TakeColumnProps) {
  const number = takeNumber(shot, take);
  const stale = isStale(take, shot);
  const picture = usePicture(pictureUrl(take));
  const isDone = take.status === "done";
  const isApproved = take.id === shot.approvedTakeId;

  return (
    <div className="flex w-54 shrink-0 flex-col gap-2">
      <div
        className={cn(
          "relative h-96 overflow-hidden rounded-lg border-2 bg-background transition-colors",
          isShown ? "border-foreground" : "border-input",
        )}
      >
        {take.status !== "done" && (
          <UnfinishedTake isPressed={isShown} number={number} onClick={onPick} take={take} />
        )}
        {picture.url && (
          <TakePicture
            isPressed={isShown}
            isStale={stale}
            label={takeLabel(number, { stale, isApproved })}
            onClick={onPick}
            picture={picture}
          />
        )}
      </div>
      <div className="flex min-h-10 items-center justify-between">
        <span className="font-medium">{TEXTS.take.name(number)}</span>
        {isDone && stale && <span className="text-muted-foreground">{TEXTS.takes.stale}</span>}
        {isApproved && (
          <span className="fade-in font-semibold text-approved">{TEXTS.takes.approved}</span>
        )}
        {canApprove(take, shot) && (
          <ApproveButton
            onApprove={onApprove}
            status={picture.status}
            variant={isShown ? "default" : "outline"}
          />
        )}
      </div>
    </div>
  );
}

interface UnfinishedTakeProps {
  take: Take;
  number: number;
  isPressed: boolean;
  onClick: () => void;
}

function UnfinishedTake({ take, number, isPressed, onClick }: UnfinishedTakeProps) {
  const status = take.status === "done" ? "ready" : take.status;

  return (
    <button
      aria-label={`${TEXTS.take.name(number)}, ${TEXTS.status[status].toLowerCase()}`}
      aria-pressed={isPressed}
      className="absolute inset-0 grid place-items-center px-3 text-[13px] text-destructive-text -outline-offset-4"
      onClick={onClick}
      type="button"
    >
      {status === "error" ? take.error : <Activity covers={false} take={take} />}
    </button>
  );
}
