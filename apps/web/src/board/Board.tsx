import type { SceneDetail } from "@storyboard/shared";
import { useQuery } from "@tanstack/react-query";
import { Info, type LucideIcon, TriangleAlert } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { charactersQuery, settingsQuery } from "../store/queries.ts";
import { useQueue } from "../store/useQueue.ts";
import { TEXTS } from "../texts.ts";
import { BoardBar } from "./BoardBar.tsx";
import { BoardFrame } from "./BoardFrame.tsx";
import { summarize } from "./boardSummary.ts";
import { CutCard } from "./CutCard.tsx";
import { QueuePanel } from "./QueuePanel.tsx";
import { SceneCard } from "./SceneCard.tsx";
import { ShotCard } from "./ShotCard.tsx";
import { queuePlace } from "./shotState.ts";
import { useAnnouncements } from "./useAnnouncements.ts";
import { useApprovable } from "./useApprovable.ts";
import { usePicks } from "./usePicks.ts";

const NO_CHARACTERS: never[] = [];
const ENTRANCE_STEP_MS = 30;
const ENTRANCE_ITEMS = 6;

export function Board({ detail }: { detail: SceneDetail }) {
  const { scene, shots } = detail;
  const queue = useQueue();
  const { data: settings } = useQuery(settingsQuery);
  const { data: characters = NO_CHARACTERS } = useQuery(charactersQuery);

  // Not in the cards: "approve all" sends exactly what they show.
  const { picks, pick } = usePicks(shots);
  const approvals = useApprovable(shots, picks);

  const summary = summarize(shots);
  useAnnouncements(shots);

  return (
    <BoardFrame
      header={<BoardBar approvals={approvals} detail={detail} summary={summary} />}
      queue={<QueuePanel sceneId={scene.id} turns={summary.turns} />}
      remarks={<SceneRemarks scene={scene} />}
    >
      <SceneCard characters={characters} detail={detail} />
      {shots.map((shot, index) => (
        <ShotCard
          characters={characters}
          className={index < ENTRANCE_ITEMS ? "rise-in" : undefined}
          key={shot.id}
          onPick={pick}
          picked={picks[shot.id]}
          place={queuePlace(queue, shot.id)}
          settings={settings}
          shot={shot}
          style={ENTRANCE_DELAYS[index]}
        />
      ))}
      <CutCard shots={shots} />
    </BoardFrame>
  );
}

/** Built once, so that unchanged cards are not rendered again. */
const ENTRANCE_DELAYS = Array.from({ length: ENTRANCE_ITEMS }, (_, index) => ({
  animationDelay: `${index * ENTRANCE_STEP_MS}ms`,
}));

/** Remarks that belong to no shot: lost lines, corrections that were cut short, unchecked lines. */
function SceneRemarks({ scene: { breakdownError, breakdownIssues } }: Pick<SceneDetail, "scene">) {
  const notes = breakdownIssues.filter(({ code }) => code === "text_not_checked");
  const problems = breakdownIssues.filter((issue) => !notes.includes(issue));
  const messagesOf = (issues: typeof breakdownIssues) => issues.map(({ message }) => message);

  return (
    <>
      <Remarks
        className="border-destructive bg-destructive-soft text-destructive-text"
        icon={TriangleAlert}
        label={TEXTS.board.remarks}
        messages={[...(breakdownError ? [breakdownError] : []), ...messagesOf(problems)]}
      />
      <Remarks
        className="bg-card text-muted-foreground"
        icon={Info}
        label={TEXTS.issue.text_not_checked}
        messages={messagesOf(notes)}
      />
    </>
  );
}

interface RemarksProps {
  label: string;
  messages: readonly string[];
  icon: LucideIcon;
  className: string;
}

function Remarks({ label, messages, icon: Icon, className }: RemarksProps) {
  if (messages.length === 0) return null;

  return (
    <section
      aria-label={label}
      className={cn("mx-6 mt-6 flex gap-3 rounded-[10px] border px-4 py-3 max-[560px]:mx-3", className)}
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <ul className="flex min-w-0 flex-col gap-1">
        {messages.map((message, index) => (
          // The same words can be lost twice, so a message is not unique.
          <li key={index}>{message}</li>
        ))}
      </ul>
    </section>
  );
}
