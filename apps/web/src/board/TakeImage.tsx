import { ImageOff } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { isLoaded, type Picture, usePicture } from "./usePicture.ts";

interface PictureImageProps {
  picture: Picture;
  className?: string;
  /** Shows all of the picture; otherwise it fills the frame and may be cut. */
  isWhole?: boolean;
}

/** Stays empty until its picture is loaded: another take in its place would lie. */
export function PictureImage({ picture, className, isWhole = false }: PictureImageProps) {
  const { url, status, attempt, finish } = picture;
  const image = useRef<HTMLImageElement>(null);
  const previous = usePrevious(url);

  // A cached picture is ready before the first paint, so it needs no loading state.
  useLayoutEffect(() => {
    if (image.current?.complete && image.current.naturalWidth > 0) finish("loaded");
  }, [url, attempt]);

  if (!url) return null;

  // Both are ready, so one can fade into the other.
  const fill = cn("absolute inset-0 size-full", isWhole ? "object-contain" : "object-cover");
  const isReplacing = previous !== null && status === "loaded" && isLoaded(previous);

  return (
    <span className={cn("relative block size-full", className)}>
      {isReplacing && <img alt="" className={fill} src={previous} />}
      <img
        alt=""
        className={cn(fill, status === "loaded" ? "fade-in" : "opacity-0")}
        key={`${url} ${attempt}`}
        onError={() => finish("failed")}
        onLoad={() => finish("loaded")}
        ref={image}
        src={url}
      />
    </span>
  );
}

/** The address that this frame showed before the current one. */
function usePrevious(url: string | null): string | null {
  const [shown, setShown] = useState({ url, previous: null as string | null });
  if (shown.url === url) return shown.previous;

  setShown({ url, previous: shown.url });
  return shown.url;
}

/** A small picture. It is reloaded from the large one. */
export function TakeImage({ url, className }: { url: string; className?: string }) {
  const picture = usePicture(url);

  if (picture.status === "failed") {
    return (
      <span className="grid size-full place-items-center text-muted-foreground">
        <ImageOff aria-hidden className="size-4 max-w-full" />
      </span>
    );
  }

  return <PictureImage className={className} picture={picture} />;
}
