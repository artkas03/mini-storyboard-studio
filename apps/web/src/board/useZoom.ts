import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

/** The largest zoom, unless the picture has more detail to show. */
const CLICK_SCALE = 2.5;
const DRAG_PX = 4;
const KEY_STEP_PX = 80;
/** One notch of a mouse wheel is 100 px, and changes the size by about a fifth. */
const WHEEL_SPEED = 0.002;

const KEY_MOVES: Record<string, Point> = {
  ArrowLeft: { x: KEY_STEP_PX, y: 0 },
  ArrowRight: { x: -KEY_STEP_PX, y: 0 },
  ArrowUp: { x: 0, y: KEY_STEP_PX },
  ArrowDown: { x: 0, y: -KEY_STEP_PX },
};

interface Point {
  x: number;
  y: number;
}

interface Zoom extends Point {
  scale: number;
}

const FIT: Zoom = { scale: 1, x: 0, y: 0 };

/**
 * A picture in a stage: a click zooms to its place or back, the wheel zooms around the pointer,
 * a zoomed picture can be dragged.
 * Another picture starts without a zoom.
 */
export function useZoom(pictureId: string) {
  const [state, setState] = useState<{ pictureId: string; zoom: Zoom | null } | null>(null);
  const zoom = state?.pictureId === pictureId ? state.zoom : null;
  const setZoom = (next: Zoom | null) => setState({ pictureId, zoom: next });
  const [isDragging, setDragging] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const press = useRef<(Point & { moved: boolean }) | null>(null);

  // React listens to the wheel passively, and then the browser would scroll or zoom the page.
  useEffect(() => {
    const element = stage.current;
    if (!element) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!element.querySelector("img")) return;

      const at = fromCenter(element, event);
      const factor = Math.exp(-event.deltaY * WHEEL_SPEED);
      // Several may come before the next render, so each goes on from the one before it.
      setState((current) => {
        const from = (current?.pictureId === pictureId && current.zoom) || FIT;
        const scale = Math.min(from.scale * factor, maxScale(element));
        return { pictureId, zoom: scale > 1 ? around(element, at, from, scale) : null };
      });
    };

    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [pictureId]);

  const moveTo = (scale: number, x: number, y: number) => {
    if (stage.current) setZoom(inside(stage.current, scale, x, y));
  };

  const toggle = (event: MouseEvent) => {
    // The second click of a double click would undo the first one.
    if (press.current?.moved || event.detail > 1) return;
    if (zoom || !stage.current) {
      setZoom(null);
      return;
    }

    // The keyboard has no place on the picture, so it zooms to the middle.
    const at = event.detail > 0 ? fromCenter(stage.current, event) : { x: 0, y: 0 };
    setZoom(around(stage.current, at, FIT, maxScale(stage.current)));
  };

  const endDrag = () => setDragging(false);

  return {
    isZoomed: zoom !== null,
    toggle,
    stageProps: {
      ref: stage,
      onPointerDown: ({ clientX, clientY }: PointerEvent) => {
        press.current = { x: clientX, y: clientY, moved: false };
      },
      onPointerMove: ({ buttons, clientX, clientY, currentTarget, pointerId }: PointerEvent) => {
        const from = press.current;
        if (!zoom || !from || buttons !== 1) return;

        const shift = { x: clientX - from.x, y: clientY - from.y };
        if (!from.moved && Math.hypot(shift.x, shift.y) < DRAG_PX) return;
        if (!from.moved) currentTarget.setPointerCapture(pointerId);

        press.current = { x: clientX, y: clientY, moved: true };
        setDragging(true);
        moveTo(zoom.scale, zoom.x + shift.x, zoom.y + shift.y);
      },
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onKeyDown: (event: KeyboardEvent) => {
        press.current = null;
        const shift = KEY_MOVES[event.key];
        if (!zoom || !shift) return;

        event.preventDefault();
        event.stopPropagation();
        moveTo(zoom.scale, zoom.x + shift.x, zoom.y + shift.y);
      },
    },
    style: {
      transform: zoom ? `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})` : "none",
      transition: isDragging ? "none" : "transform 200ms var(--ease)",
    },
  };
}

function fromCenter(stage: HTMLElement, { clientX, clientY }: MouseEvent | WheelEvent): Point {
  const { left, top, width, height } = stage.getBoundingClientRect();
  return { x: clientX - left - width / 2, y: clientY - top - height / 2 };
}

function maxScale(stage: HTMLElement): number {
  const { naturalWidth, width } = fitted(stage);
  return Math.max(CLICK_SCALE, naturalWidth / width);
}

/** Changes the size so that the given place of the picture stays where it is. */
function around(stage: HTMLElement, at: Point, from: Zoom, scale: number): Zoom {
  const ratio = scale / from.scale;
  return inside(stage, scale, at.x - (at.x - from.x) * ratio, at.y - (at.y - from.y) * ratio);
}

/** The size of the whole picture in the stage before any zoom. */
function fitted(stage: HTMLElement) {
  // The first one may be the previous picture, which is fading out.
  const image = stage.querySelector<HTMLImageElement>("img:last-of-type");
  const { naturalWidth = 0, naturalHeight = 0 } = image ?? {};
  const { clientWidth, clientHeight } = stage;
  if (naturalWidth === 0) return { naturalWidth: 1, width: clientWidth, height: clientHeight };

  const fit = Math.min(clientWidth / naturalWidth, clientHeight / naturalHeight);
  return { naturalWidth, width: naturalWidth * fit, height: naturalHeight * fit };
}

/** The edge of the picture never comes inside the stage. */
function inside(stage: HTMLElement, scale: number, x: number, y: number): Zoom {
  const { width, height } = fitted(stage);
  const limit = (value: number, size: number, room: number) => {
    const max = Math.max((size * scale - room) / 2, 0);
    return Math.min(Math.max(value, -max), max);
  };

  return {
    scale,
    x: limit(x, width, stage.clientWidth),
    y: limit(y, height, stage.clientHeight),
  };
}
