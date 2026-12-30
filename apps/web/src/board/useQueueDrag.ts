import { Scroller } from "@dnd-kit/dom";
import type { DragDropManager, DragDropProvider } from "@dnd-kit/react";
import type { QueueItem } from "@storyboard/shared";
import { type ComponentProps, useEffect, useState } from "react";
import { announce } from "../lib/announce.tsx";
import { showToast } from "../lib/toast.tsx";
import { useMoveTake } from "../store/useQueue.ts";
import { TEXTS } from "../texts.ts";
import type { TurnItem } from "./boardSummary.ts";
import { queueName, ROW_PITCH_PX } from "./queueDrag.ts";

const EDGE_PX = 48;
const MAX_SCROLL_PX = 10;

interface Rows {
  turns: readonly TurnItem[];
  running: readonly QueueItem[];
  waiting: readonly QueueItem[];
}

/** What was true when the row was lifted. */
interface Drag {
  rows: Rows;
  item: QueueItem;
  startSlot: number;
  manager: DragDropManager;
  group: Element;
  groupTop: number;
}

type Handlers = Pick<
  ComponentProps<typeof DragDropProvider>,
  "onDragStart" | "onDragMove" | "onDragEnd"
>;

/** While a row is held, the panel shows the rows of that moment, whatever the server sends. */
export function useQueueDrag(live: Rows, panel: Element | null) {
  const { mutate: move } = useMoveTake();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [slot, setSlot] = useState(0);

  const isHeld = ({ takeId }: QueueItem) => takeId === drag?.item.takeId;
  const isRunning = live.running.some(isHeld);
  const isWaiting = live.waiting.some(isHeld);

  useEffect(() => {
    if (!drag || isWaiting) return;

    const { started, gone } = TEXTS.queue.drag;
    const text = (isRunning ? started : gone)(TEXTS.shot.title(drag.item.shotN));
    showToast({ kind: "info", text });
    drag.manager.actions.stop({ canceled: true });
  }, [drag, isRunning, isWaiting]);

  // Every frame: a pointer at rest near the edge keeps the list scrolling.
  useEffect(() => {
    if (!drag || !panel) return;

    let last = drag.startSlot;
    const step = () => {
      scrollNearEdge(panel, drag.manager);

      const next = slotOf(drag);
      if (next !== last) {
        last = next;
        setSlot(next);
        announce(TEXTS.queue.drag.moved(queueName(drag.item), next + 1));
      }
      frame = requestAnimationFrame(step);
    };
    let frame = requestAnimationFrame(step);

    return () => cancelAnimationFrame(frame);
  }, [drag, panel]);

  const handlers: Handlers = {
    onDragStart: ({ operation: { source } }, manager) => {
      const startSlot = live.waiting.findIndex(({ takeId }) => takeId === source?.id);
      const item = live.waiting[startSlot];
      const group = source?.element?.closest(".queue-group");
      if (!item || !group) return;

      // It scrolls the page too. Here only the panel may move.
      manager.registry.plugins.get(Scroller)?.disable();
      setSlot(startSlot);
      setDrag({
        rows: live,
        item,
        startSlot,
        manager,
        group,
        groupTop: group.getBoundingClientRect().top,
      });
    },

    onDragMove: (event) => {
      // Only the keyboard moves by steps. Past the end they would have to be taken back.
      if (drag && event.by && !isInList(drag, slotOf(drag) + Math.sign(event.by.y))) {
        event.preventDefault();
      }
    },

    onDragEnd: ({ canceled }) => {
      if (!drag) return;

      setDrag(null);
      const end = slotOf(drag);
      if (canceled || end === drag.startSlot) return;

      move({
        takeId: drag.item.takeId,
        afterTakeId: orderWith(drag, end)[end - 1]?.takeId ?? null,
      });
    },
  };

  return {
    rows: drag ? { ...drag.rows, waiting: orderWith(drag, slot) } : live,
    handlers,
  };
}

/** Counted from the pointer, not from the other rows, which may still be on their way. */
function slotOf({ manager, startSlot, group, groupTop, rows }: Drag): number {
  const { current, initial } = manager.dragOperation.position;
  const scrolled = group.getBoundingClientRect().top - groupTop;
  const shift = Math.round((current.y - initial.y - scrolled) / ROW_PITCH_PX);

  return Math.min(Math.max(startSlot + shift, 0), rows.waiting.length - 1);
}

const isInList = ({ rows }: Drag, slot: number) => slot >= 0 && slot < rows.waiting.length;

function orderWith({ rows: { waiting }, startSlot, item }: Drag, slot: number) {
  return waiting.toSpliced(startSlot, 1).toSpliced(slot, 0, item);
}

function scrollNearEdge(panel: Element, manager: DragDropManager): void {
  const { activatorEvent, position } = manager.dragOperation;
  const { top, bottom: panelBottom } = panel.getBoundingClientRect();
  // At the top of the page the end of the panel is below the window.
  const bottom = Math.min(panelBottom, window.innerHeight);
  const { y } = position.current;

  const past = Math.max(y - (bottom - EDGE_PX), 0) + Math.min(y - (top + EDGE_PX), 0);
  if (past === 0) return;

  const before = panel.scrollTop;
  panel.scrollTop += Math.min(Math.max(past / 4, -MAX_SCROLL_PX), MAX_SCROLL_PX);

  // A row moved by keys stays on its place in the list, not on the screen.
  if (activatorEvent instanceof KeyboardEvent && panel.scrollTop !== before) {
    manager.actions.move({ by: { x: 0, y: before - panel.scrollTop }, propagate: false });
  }
}
