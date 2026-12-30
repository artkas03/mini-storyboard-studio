import type { Scene } from "@storyboard/shared";
import { LoaderCircle } from "lucide-react";
import { Elapsed, useElapsed } from "../lib/clock.tsx";
import { TEXTS } from "../texts.ts";
import { PageTitle } from "../ui/PageTitle.tsx";
import { BoardSkeleton } from "./BoardSkeleton.tsx";

const USUAL_SECONDS = 60;

export function Splitting({ scene }: { scene: Scene }) {
  const since = scene.breakdownStartedAt ?? scene.createdAt;

  return (
    <main>
      <BoardSkeleton>
        <PageTitle className="min-w-0 truncate text-xl leading-7">{scene.title}</PageTitle>
        <p className="inline-flex shrink-0 items-center gap-2 text-busy-text">
          <LoaderCircle aria-hidden className="size-4 animate-spin text-busy" />
          <span role="status">{TEXTS.splitting}</span>
          <Elapsed since={since} />
        </p>
        <WaitingNote since={since} />
      </BoardSkeleton>
    </main>
  );
}

/** As wide as the longer text, so the change moves nothing in the row. */
function WaitingNote({ since }: { since: string }) {
  const isLong = useElapsed(since) >= USUAL_SECONDS;

  return (
    <p className="w-[430px] shrink-0 text-[13px] text-muted-foreground" role="status">
      {isLong ? TEXTS.splittingLong : TEXTS.splittingUsual}
    </p>
  );
}
