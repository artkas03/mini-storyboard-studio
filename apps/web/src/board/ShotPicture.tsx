import type { ShotView, Take } from "@storyboard/shared";
import { Clock, Image, LoaderCircle, Maximize2 } from "lucide-react";
import { Elapsed } from "../lib/clock.tsx";
import { cn } from "../lib/cn.ts";
import { TEXTS } from "../texts.ts";
import { IconButton } from "../ui/button.tsx";
import { activeTake, isStale, lastFailure, takeNumber } from "./shotState.ts";
import { TakePicture } from "./TakePicture.tsx";
import type { Picture } from "./usePicture.ts";

interface ShotPictureProps {
  shot: ShotView;
  take: Take | undefined;
  picture: Picture;
  /** Why the last action on this shot did not work. */
  actionError: string | null;
  onOpen: () => void;
  openLabel: string;
  onEnlarge: () => void;
}

/** The frame keeps its size in every state, so nothing moves when a result arrives. */
export function ShotPicture(props: ShotPictureProps) {
  const { shot, take, picture, actionError, onOpen, openLabel, onEnlarge } = props;
  const active = activeTake(shot);
  const problem = actionError ?? problemOf(shot);

  return (
    <div className="shot-picture">
      {!take && !active && (
        <Image aria-hidden className="absolute inset-0 m-auto size-6 stroke-[1.5] text-wire" />
      )}
      {!take && shot.takes.length > 0 && (
        <button
          aria-label={openLabel}
          className="absolute inset-0 !cursor-zoom-in -outline-offset-4"
          onClick={onOpen}
          type="button"
        />
      )}
      {take && picture.url && (
        <TakePicture
          className="!cursor-zoom-in"
          isBusy={active !== undefined}
          isStale={isStale(take, shot)}
          label={openLabel}
          onClick={onOpen}
          picture={picture}
        />
      )}
      {take && <TakeBadge isStale={isStale(take, shot)} number={takeNumber(shot, take)} />}
      {active && <Activity covers={take !== undefined} take={active} />}
      {problem && <Problem text={problem} />}
      {take && picture.status === "loaded" && (
        <EnlargeButton n={shot.n} onClick={onEnlarge} />
      )}
    </div>
  );
}

/** Shown while its frame is hovered. */
export function EnlargeButton({ n, onClick }: { n: number; onClick: () => void }) {
  return (
    <IconButton
      className="picture-button bg-background/80 hover:bg-background"
      label={TEXTS.shot.enlarge(n)}
      onClick={onClick}
    >
      <Maximize2 aria-hidden />
    </IconButton>
  );
}

/** A long line is marked in the text itself, other problems have only their reason to show. */
function problemOf(shot: ShotView): string | null {
  const issue = shot.issues.find(({ code }) => code !== "line_too_long");
  if (issue) return issue.message;

  return activeTake(shot) ? null : (lastFailure(shot)?.error ?? null);
}

function TakeBadge({ number, isStale: stale }: { number: number; isStale: boolean }) {
  return (
    <span className="pointer-events-none absolute top-2 left-2 rounded-md border bg-background/80 px-2 py-0.5 text-xs font-medium">
      {TEXTS.take.name(number)}
      {stale && ` · ${TEXTS.take.stale}`}
    </span>
  );
}

export function Activity({ take, covers }: { take: Take; covers: boolean }) {
  const isRunning = take.status === "generating";

  return (
    <div
      className={cn(
        "fade-in pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2",
        covers && "bg-background/65",
        isRunning ? "text-busy-text" : "text-muted-foreground",
      )}
    >
      {isRunning ? (
        <LoaderCircle aria-hidden className="size-6 animate-spin stroke-[1.5]" />
      ) : (
        <Clock aria-hidden className="size-6 stroke-[1.5]" />
      )}
      <span className="h-5">{take.startedAt && <Elapsed since={take.startedAt} />}</span>
    </div>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <p
      className="fade-in absolute inset-x-0 bottom-0 line-clamp-6 bg-destructive-soft px-3 py-2 text-[13px] leading-[1.35] text-destructive-text"
      title={text}
    >
      {text}
    </p>
  );
}
