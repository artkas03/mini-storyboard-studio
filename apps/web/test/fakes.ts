import {
  type Model,
  type BreakdownStatus,
  DEFAULT_SETTINGS,
  type SceneDetail,
  type SceneList,
  type SceneListItem,
  type ServerEvent,
  type ShotView,
  type Take,
  type TakeStatus,
} from "@storyboard/shared";
import { vi } from "vitest";

export function sceneDetail(
  breakdownStatus: BreakdownStatus,
  { id = "scene-1", shots = [] }: { id?: string; shots?: ShotView[] } = {},
): SceneDetail {
  return {
    scene: {
      id,
      title: "INT. ROOFTOP",
      sourceText: "INT. ROOFTOP\nMaya waits.",
      breakdownStatus,
      breakdownError: breakdownStatus === "failed" ? "Gemini зараз перевантажений." : null,
      breakdownErrorCode: breakdownStatus === "failed" ? "overloaded" : null,
      breakdownIssues: [],
      breakdownModel: null,
      createdAt: "2026-12-29T10:00:00.000Z",
      breakdownStartedAt: "2026-12-29T10:00:00.000Z",
      archivedAt: null,
    },
    shots,
  };
}

export function sceneItem(id: string, overrides: Partial<SceneListItem> = {}): SceneListItem {
  const { sourceText: _, ...scene } = sceneDetail("ready", { id }).scene;
  return { ...scene, title: `Scene ${id}`, progress: { approved: 1, total: 3 }, ...overrides };
}

export function sceneList(
  scenes: SceneListItem[],
  { nextCursor = null, archivedCount = 0 }: Partial<SceneList> = {},
): SceneList {
  return { scenes, nextCursor, archivedCount };
}

export function shotView(overrides: Partial<ShotView> = {}): ShotView {
  return {
    id: "shot-1",
    sceneId: "scene-1",
    n: 1,
    duration: 3,
    characters: ["maya"],
    action: "Maya looks at the city.",
    line: { speaker: "maya", text: "You came." },
    location: "Rooftop",
    timeOfDay: "Night",
    outfits: { maya: "red silk slip dress" },
    version: 1,
    issues: [],
    takes: [],
    approvedTakeId: null,
    ...overrides,
  };
}

const TIME = "2026-12-29T10:00:00.000Z";

export function take(id: string, status: TakeStatus, overrides: Partial<Take> = {}): Take {
  return {
    id,
    shotId: "shot-1",
    shotVersion: 1,
    status,
    prompt: `Prompt of ${id}\nMaya: 28, brown eyes; wearing red silk slip dress\n`,
    seed: id,
    imageUrl: status === "done" ? `https://picsum.photos/seed/${id}/360/640` : null,
    error: status === "error" ? "Генератор не зміг створити зображення." : null,
    errorCode: status === "error" ? "generation_failed" : null,
    createdAt: TIME,
    startedAt: status === "queued" ? null : TIME,
    finishedAt: status === "done" || status === "error" ? TIME : null,
    ...overrides,
  };
}

/** Answers to everything the page reads besides the scene. */
export const model = (id: string, title: string): Model => ({
  id,
  title,
  name: title.toLowerCase().replaceAll(" ", "-"),
  createdAt: "2026-01-01T00:00:00.000Z",
});

export const baseRoutes: Record<string, Answer[]> = {
  "GET /api/health": [() => json({ status: "ok", llm: { configured: true } })],
  "GET /api/settings": [() => json(DEFAULT_SETTINGS)],
  "GET /api/models": [() => json([model(DEFAULT_SETTINGS.llmModelId, "Gemini Flash")])],
  "GET /api/queue": [() => json({ items: [] })],
  "GET /api/scenes?archived=false": [() => json(sceneList([]))],
  "GET /api/characters": [
    () =>
      json([
        { id: "maya", name: "Maya", look: "28, brown eyes", outfit: "red silk slip dress" },
        { id: "claire", name: "Claire", look: "30, grey eyes", outfit: "grey suit" },
      ]),
  ],
};

/** Stands in for the browser's EventSource; a test decides what the server sends. */
export class FakeEventSource extends EventTarget {
  static readonly CLOSED = 2;
  static all: FakeEventSource[] = [];

  static get last(): FakeEventSource {
    const source = FakeEventSource.all.at(-1);
    if (!source) throw new Error("No event stream was opened");
    return source;
  }

  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    super();
    FakeEventSource.all.push(this);
  }

  connect(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  send({ type, data }: ServerEvent): void {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
  }

  /** `isFinal` is what a browser reports when it will not reconnect by itself. */
  fail(isFinal: boolean): void {
    this.readyState = isFinal ? 2 : 0;
    this.onerror?.();
  }

  close(): void {
    this.readyState = 2;
  }
}

/** Stands in for the browser's layout: a test says whether the end of the list is in view. */
export class FakeIntersectionObserver {
  private static readonly active = new Set<FakeIntersectionObserver>();
  private static isInView = false;

  /** Like a browser, tells every observer about a change. */
  static setInView(isInView: boolean): void {
    FakeIntersectionObserver.isInView = isInView;
    for (const observer of FakeIntersectionObserver.active) observer.observe();
  }

  static reset(): void {
    FakeIntersectionObserver.active.clear();
    FakeIntersectionObserver.isInView = false;
  }

  private boundingClientRect = document.body.getBoundingClientRect();

  constructor(private readonly onChange: (entries: object[]) => void) {}

  /** The first report comes a moment later. */
  observe(): void {
    FakeIntersectionObserver.active.add(this);
    setTimeout(() => {
      if (!FakeIntersectionObserver.active.has(this)) return;
      this.onChange([
        {
          isIntersecting: FakeIntersectionObserver.isInView,
          boundingClientRect: this.boundingClientRect,
        },
      ]);
    });
  }

  disconnect(): void {
    FakeIntersectionObserver.active.delete(this);
  }
}

/** jsdom loads no pictures: they are either ready at once or finished by the test. */
export function stubPictures(mode: "cached" | "manual"): void {
  const isCached = mode === "cached";
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(isCached);
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(isCached ? 360 : 0);
}

/** What jsdom lacks. */
export function stubBrowser(): void {
  FakeEventSource.all = [];
  FakeIntersectionObserver.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("scrollTo", () => {});
  Element.prototype.scrollTo = () => {};
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
}

/** What the drag library needs and jsdom lacks. Everything is tall: no edge is near. */
export function stubDragging(): void {
  const box = { x: 0, left: 0, right: 300, width: 300, y: -5000, top: -5000, bottom: 5000 };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    ...box,
    height: 10_000,
    toJSON: () => box,
  });
  Object.assign(Element.prototype, {
    setPointerCapture: () => {},
    getAnimations: () => [],
    animate: () => ({ finished: Promise.resolve(), cancel: () => {}, finish: () => {} }),
  });
  Object.assign(document, { getAnimations: () => [] });
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

export function apiError(status: number, message: string, fields?: Record<string, string>) {
  return json({ error: { code: "conflict", message, fields } }, status);
}

export function networkError(): Promise<Response> {
  return Promise.reject(new TypeError("Failed to fetch"));
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

export function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

type Answer = () => Response | Promise<Response>;

/** Answers requests to each "METHOD /path" in order; the last answer repeats. */
export function fakeServer(routes: Record<string, Answer[]>) {
  const calls: { route: string; signal: AbortSignal | null; body: unknown }[] = [];

  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const route = `${init?.method ?? "GET"} ${url}`;
    const answers = routes[route];
    if (!answers) throw new Error(`Unexpected request: ${route}`);

    const seen = calls.filter((call) => call.route === route).length;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ route, signal: init?.signal ?? null, body });

    const answer = answers[Math.min(seen, answers.length - 1)];
    if (!answer) throw new Error(`No answers for: ${route}`);
    return answer();
  });

  return {
    calls,
    bodies: (route: string) => calls.filter((call) => call.route === route).map((c) => c.body),
    count: (route: string) => calls.filter((call) => call.route === route).length,
  };
}
