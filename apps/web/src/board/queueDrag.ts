import {
  Accessibility,
  type DragEndEvent,
  type Draggable,
  type DragStartEvent,
  Feedback,
  KeyboardSensor,
  PointerSensor,
} from "@dnd-kit/dom";
import { RestrictToElement } from "@dnd-kit/dom/modifiers";
import type { DragDropProvider } from "@dnd-kit/react";
import type { QueueItem } from "@storyboard/shared";
import type { ComponentProps } from "react";
import { TEXTS } from "../texts.ts";

type ProviderProps = ComponentProps<typeof DragDropProvider>;

export const ROW_MOTION = { duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/** A row and the gap under it, see .queue-item. */
export const ROW_PITCH_PX = 40;

/** Without the library's own sorting, which moves elements behind React's back. */
export const ROW_PLUGINS = [];

export const queueName = ({ shotN, sceneTitle }: QueueItem) =>
  `${TEXTS.shot.title(shotN)}, ${sceneTitle}`;

const nameOf = ({ data }: Draggable) => String(data.name);
const placeOf = ({ data }: Draggable) => Number(data.place);

/** An arrow key moves by one row. */
export const QUEUE_SENSORS = [
  PointerSensor,
  KeyboardSensor.configure({ offset: { x: 0, y: ROW_PITCH_PX } }),
];

export const QUEUE_PLUGINS: ProviderProps["plugins"] = (defaults) => [
  ...defaults,
  Feedback.configure({ dropAnimation: ROW_MOTION, keyboardTransition: ROW_MOTION }),
  Accessibility.configure({
    screenReaderInstructions: { draggable: TEXTS.queue.drag.help },
    announcements: {
      dragstart: ({ operation: { source } }: DragStartEvent) =>
        source ? TEXTS.queue.drag.lifted(nameOf(source), placeOf(source)) : undefined,
      dragend: ({ operation: { source }, canceled }: DragEndEvent) => {
        if (!source) return undefined;
        return canceled
          ? TEXTS.queue.drag.canceled(nameOf(source))
          : TEXTS.queue.drag.dropped(nameOf(source), placeOf(source));
      },
    },
  }),
];

/** A waiting take cannot leave its group, so it never gets above a running one. */
export const QUEUE_MODIFIERS = [
  RestrictToElement.configure({
    element: ({ source }) => source?.element?.closest(".queue-group") ?? null,
  }),
];
