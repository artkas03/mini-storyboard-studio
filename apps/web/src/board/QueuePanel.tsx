import { DragDropProvider } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { MAX_CONCURRENT_GENERATIONS, type QueueItem } from "@storyboard/shared";
import { GripVertical, LoaderCircle } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Elapsed } from "../lib/clock.tsx";
import { cn } from "../lib/cn.ts";
import { navigate, scenePath } from "../lib/route.ts";
import { isWaiting, useQueue } from "../store/useQueue.ts";
import { TEXTS } from "../texts.ts";
import type { TurnItem } from "./boardSummary.ts";
import { StatusIcon } from "./StatusIcon.tsx";
import {
  QUEUE_MODIFIERS,
  QUEUE_PLUGINS,
  QUEUE_SENSORS,
  queueName,
  ROW_MOTION,
  ROW_PLUGINS,
} from "./queueDrag.ts";
import { scrollToShot } from "./scrollToShot.ts";
import { useQueueDrag } from "./useQueueDrag.ts";

interface QueuePanelProps {
  sceneId: string;
  turns: readonly TurnItem[];
}

const PANEL =
  "sticky top-[calc(var(--bar,130px)+24px)] hidden max-h-[calc(100vh-var(--bar,130px)-48px)] overflow-auto rounded-[10px] border bg-card tablet:block";

export function QueuePanel({ sceneId, turns }: QueuePanelProps) {
  // Read here and not by the board: a dropped row and its move must come in one render.
  const items = useQueue()?.items ?? [];
  const live = {
    turns,
    running: items.filter((item) => !isWaiting(item)),
    waiting: items.filter(isWaiting),
  };
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const { rows, handlers } = useQueueDrag(live, panel);

  return (
    <aside
      aria-label={TEXTS.queue.title}
      className={PANEL}
      ref={setPanel}
    >
      <div className="node-title pr-4">
        <h2 className="mr-auto text-sm font-semibold">{TEXTS.queue.title}</h2>
        <Slots busy={live.running.length} />
      </div>
      <DragDropProvider
        {...handlers}
        modifiers={QUEUE_MODIFIERS}
        plugins={QUEUE_PLUGINS}
        sensors={QUEUE_SENSORS}
      >
        <div className="p-2 empty:hidden">
          <Group items={rows.turns} label={TEXTS.queue.needsYou}>
            {(turn) => <Turn key={turn.shotId} turn={turn} />}
          </Group>
          <Group items={rows.running} label={TEXTS.queue.generating}>
            {(item) => (
              <QueueRow isOpenScene={item.sceneId === sceneId} item={item} key={item.takeId}>
                {item.startedAt && <Elapsed since={item.startedAt} />}
              </QueueRow>
            )}
          </Group>
          <Group items={rows.waiting} label={TEXTS.queue.waiting}>
            {(item, index) => (
              <WaitingRow
                index={index}
                isOpenScene={item.sceneId === sceneId}
                item={item}
                key={item.takeId}
              />
            )}
          </Group>
        </div>
      </DragDropProvider>
    </aside>
  );
}

export function QueueSkeleton() {
  return (
    <div aria-hidden className={PANEL}>
      <div className="node-title">
        <div className="h-3 w-14 rounded-xs bg-secondary" />
      </div>
    </div>
  );
}

function Slots({ busy }: { busy: number }) {
  const label = TEXTS.queue.slots(busy, MAX_CONCURRENT_GENERATIONS);

  return (
    <span aria-label={label} className="flex gap-1" role="img" title={label}>
      {Array.from({ length: MAX_CONCURRENT_GENERATIONS }, (_, slot) => (
        <span
          className={cn(
            "h-1.5 w-4 rounded-xs transition-colors",
            slot < busy ? "bg-busy" : "bg-wire",
          )}
          key={slot}
        />
      ))}
    </span>
  );
}

interface GroupProps<T> {
  label: string;
  items: readonly T[];
  children: (item: T, index: number) => ReactNode;
}

function Group<T>({ label, items, children }: GroupProps<T>) {
  if (items.length === 0) return null;

  return (
    <fieldset aria-label={label} className="queue-group flex min-w-0 flex-col gap-1">
      {items.map(children)}
    </fieldset>
  );
}

function Turn({ turn: { shotId, n, status } }: { turn: TurnItem }) {
  return (
    <button
      aria-label={TEXTS.queue.todoLabel[status](n)}
      className="queue-row"
      onClick={() => scrollToShot(shotId)}
      type="button"
    >
      <StatusIcon
        className={status === "ready" ? "text-turn" : "text-destructive"}
        status={status}
      />
      <span className="mr-auto">{TEXTS.shot.title(n)}</span>
      <span className="text-[13px] text-muted-foreground">{TEXTS.queue.todo[status]}</span>
    </button>
  );
}

interface WaitingRowProps {
  item: QueueItem;
  index: number;
  isOpenScene: boolean;
}

function WaitingRow({ item, index, isOpenScene }: WaitingRowProps) {
  const name = queueName(item);
  const { ref, handleRef, isDragSource } = useSortable({
    id: item.takeId,
    index,
    data: { name, place: index + 1 },
    plugins: ROW_PLUGINS,
    transition: ROW_MOTION,
  });

  return (
    <div className="queue-item" data-dragging={isDragSource || undefined} ref={ref}>
      <button
        aria-label={TEXTS.queue.drag.handle(name)}
        aria-roledescription={TEXTS.queue.drag.role}
        className="queue-handle"
        ref={handleRef}
        type="button"
      >
        <GripVertical aria-hidden className="size-4" />
      </button>
      <QueueRow isOpenScene={isOpenScene} item={item}>
        <span className="mono">{index + 1}</span>
      </QueueRow>
    </div>
  );
}

interface QueueRowProps {
  item: QueueItem;
  isOpenScene: boolean;
  children: ReactNode;
}

function QueueRow({ item, isOpenScene, children }: QueueRowProps) {
  const label = TEXTS.queue.otherScene(item.shotN, item.sceneTitle);
  const open = () =>
    isOpenScene ? scrollToShot(item.shotId) : navigate(scenePath(item.sceneId));

  return (
    <button
      className="queue-row"
      onClick={open}
      title={isOpenScene ? undefined : label}
      type="button"
    >
      {!isWaiting(item) && (
        <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin text-busy" />
      )}
      <span className="shrink-0">{TEXTS.shot.title(item.shotN)}</span>
      <span className="mr-auto truncate text-[13px] text-muted-foreground">
        {!isOpenScene && item.sceneTitle}
      </span>
      <span className="text-muted-foreground">{children}</span>
    </button>
  );
}
