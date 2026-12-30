import type { ApprovalPair, SceneDetail } from "@storyboard/shared";
import { Play, WifiOff } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { useConnectionLost } from "../store/LiveProvider.tsx";
import { useShotAction } from "../store/useSceneData.ts";
import { useKeepFocus } from "../lib/useKeepFocus.ts";
import { TEXTS } from "../texts.ts";
import { Button } from "../ui/button.tsx";
import { PageTitle } from "../ui/PageTitle.tsx";
import { ApproveAllButton } from "./ApproveAllButton.tsx";
import { ApprovedCount } from "./ApprovedCount.tsx";
import type { BoardSummary, TurnItem } from "./boardSummary.ts";
import { HEADER_ROW } from "./BoardFrame.tsx";
import { StatusIcon } from "./StatusIcon.tsx";
import { scrollToShot } from "./scrollToShot.ts";
import { Strip } from "./Strip.tsx";
import { stripCells } from "./stripScale.ts";

interface BoardBarProps {
  detail: SceneDetail;
  summary: BoardSummary;
  approvals: ApprovalPair[];
}

export function BoardBar({ detail, summary, approvals }: BoardBarProps) {
  const { scene, shots } = detail;
  const time = TEXTS.shot.seconds(stripCells(shots).total);
  const runText = summary.isRetry ? TEXTS.board.retryFailed : TEXTS.board.generateAll;
  const run = useShotAction(scene.id, scene.id);
  const keepFocus = useKeepFocus<HTMLDivElement>((row) => row.querySelector("h1"));

  return (
    <>
      {/* One row on wide screens: a long title gives way, so the buttons never move the board. */}
      <div {...keepFocus} className={cn(HEADER_ROW, "tablet:flex-nowrap")}>
        <PageTitle className="min-w-0 truncate text-xl leading-7" tooltip={scene.title}>
          {scene.title}
        </PageTitle>
        <span
          aria-label={TEXTS.board.duration(time)}
          className="mono shrink-0 border-r pr-4 text-sm text-muted-foreground"
          role="img"
          title={TEXTS.board.duration(time)}
        >
          {time}
        </span>
        {/* Gives way before the title does, and loses only the word. */}
        <ApprovedCount
          approved={summary.approved}
          className="mr-auto shrink-[9999] text-sm leading-5"
          total={shots.length}
          word={TEXTS.board.approved}
        />
        <ConnectionNote />
        <ApproveAllButton approvals={approvals} sceneId={scene.id} />
        {summary.runnable > 0 && (
          <Button
            aria-label={TEXTS.board.runLabel(runText, summary.runnable)}
            onClick={() => run.mutate({ type: "generateAll" })}
          >
            <Play aria-hidden />
            {runText}
            <span className="mono text-xs">{summary.runnable}</span>
          </Button>
        )}
      </div>
      <Strip shots={shots} />
      <TurnChips turns={summary.turns} />
    </>
  );
}

function ConnectionNote() {
  if (!useConnectionLost()) return null;

  return (
    <span
      className="fade-in inline-flex shrink-0 items-center gap-1.5 text-[13px] whitespace-nowrap text-destructive-text"
      role="status"
    >
      <WifiOff aria-hidden className="size-4" />
      {TEXTS.connectionLost}
    </span>
  );
}

/** Takes the place of the queue panel on narrow screens. */
function TurnChips({ turns }: { turns: readonly TurnItem[] }) {
  return (
    <fieldset
      aria-label={TEXTS.queue.needsYou}
      className="mt-2 flex h-11 min-w-0 items-center gap-2 overflow-x-auto tablet:hidden"
    >
      {turns.map(({ shotId, n, status }) => (
        <button
          aria-label={TEXTS.queue.todoLabel[status](n)}
          className={`tone-${status} inline-flex h-9 shrink-0 items-center gap-2 rounded-md border px-3 -outline-offset-2`}
          key={shotId}
          onClick={() => scrollToShot(shotId)}
          type="button"
        >
          <StatusIcon status={status} />
          {n}
        </button>
      ))}
    </fieldset>
  );
}
