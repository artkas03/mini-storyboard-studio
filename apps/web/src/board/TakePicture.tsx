import { LoaderCircle } from "lucide-react";
import type { MouseEvent } from "react";
import { cn } from "../lib/cn.ts";
import { useKeepFocus } from "../lib/useKeepFocus.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { PictureImage } from "./TakeImage.tsx";
import type { Picture } from "./usePicture.ts";

interface TakePictureProps {
  picture: Picture;
  label: string;
  isStale: boolean;
  /** Something else in the frame already shows that work goes on. */
  isBusy?: boolean;
  isPressed?: boolean;
  /** Shows all of the picture; otherwise it fills the frame and may be cut. */
  isWhole?: boolean;
  onClick: (event: MouseEvent) => void;
  className?: string;
}

/** A large picture that can be pressed. Fills its frame in every state. */
export function TakePicture(props: TakePictureProps) {
  const { picture, label, isStale, isBusy = false, isPressed, isWhole } = props;
  const { onClick, className } = props;
  const { status, reload } = picture;
  const keepFocus = useKeepFocus<HTMLDivElement>((frame) => frame.querySelector("button"));

  if (status === "failed") {
    return (
      <div
        {...keepFocus}
        className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-3 text-center text-[13px] text-destructive-text"
      >
        {TEXTS.shot.imageFailed}
        <Button onClick={reload} size="sm" variant="outline">
          {TEXTS.shot.reloadImage}
        </Button>
      </div>
    );
  }

  return (
    <div {...keepFocus} className="absolute inset-0">
      <button
        aria-label={label}
        aria-pressed={isPressed}
        className={cn("absolute inset-0 -outline-offset-4", className)}
        onClick={onClick}
        type="button"
      >
        <PictureImage
          className={cn(isStale && "opacity-45 grayscale")}
          isWhole={isWhole}
          picture={picture}
        />
      </button>
      {status === "loading" && !isBusy && <Loading />}
    </div>
  );
}

function Loading() {
  return (
    <span
      aria-label={TEXTS.shot.imageLoading}
      className="fade-in-late pointer-events-none absolute inset-0 grid place-items-center text-muted-foreground"
      role="status"
    >
      <LoaderCircle aria-hidden className="size-6 animate-spin stroke-[1.5]" />
    </span>
  );
}
