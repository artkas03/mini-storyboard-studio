// @vitest-environment jsdom
import type { ShotView } from "@storyboard/shared";
import type { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyEvent } from "../src/store/events.ts";
import { LiveUpdates } from "../src/store/liveUpdates.ts";
import { createQueryClient, putAnswer, sceneQuery } from "../src/store/queries.ts";
import {
  deferred,
  FakeEventSource,
  fakeServer,
  json,
  sceneDetail,
  shotView,
  stubBrowser,
} from "./fakes.ts";

const SCENE = "GET /api/scenes/scene-1";
const progress = { approved: 0, total: 1 };

const shotEvent = (shot: ShotView) =>
  ({ type: "shot.updated", data: { sceneId: shot.sceneId, shot, progress } }) as const;
const sceneWith = (action: string) => json(sceneDetail("ready", { shots: [shotView({ action })] }));

beforeEach(stubBrowser);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("order of events and answers", () => {
  const actionIn = (client: QueryClient) =>
    client.getQueryData(sceneQuery("scene-1").queryKey)?.shots[0]?.action;

  it("reads a scene again when an event overtakes its answer", async () => {
    const old = deferred<Response>();
    const server = fakeServer({ [SCENE]: [() => old.promise, () => sceneWith("new")] });
    const client = createQueryClient();

    const reading = client.fetchQuery(sceneQuery("scene-1"));
    applyEvent(client, shotEvent(shotView({ action: "new" })));
    old.resolve(sceneWith("old"));
    await reading;

    expect(actionIn(client)).toBe("new");
    expect(server.count(SCENE)).toBe(2);
  });

  it("drops the answer to an action when an event about the shot came first", async () => {
    fakeServer({ [SCENE]: [() => sceneWith("start")] });
    const client = createQueryClient();
    await client.fetchQuery(sceneQuery("scene-1"));

    const answer = deferred<ShotView>();
    const acting = putAnswer(client, "shot-1", () => answer.promise);
    applyEvent(client, shotEvent(shotView({ action: "from the event" })));
    answer.resolve(shotView({ action: "from the answer" }));
    await acting;

    expect(actionIn(client)).toBe("from the event");
  });

  it("does not show a ready scene before its shots are read", async () => {
    fakeServer({ [SCENE]: [() => json(sceneDetail("processing")), () => sceneWith("first")] });
    const client = createQueryClient();
    await client.fetchQuery(sceneQuery("scene-1"));

    const { scene } = sceneDetail("ready");
    const data = { sceneId: scene.id, scene, progress, archivedCount: 0 };
    applyEvent(client, { type: "scene.updated", data });

    const cached = client.getQueryData(sceneQuery("scene-1").queryKey);
    expect(cached?.scene.breakdownStatus).toBe("processing");
  });
});

describe("event stream", () => {
  const handlers = { onEvent: vi.fn(), onConnected: vi.fn() };
  let live: LiveUpdates;
  let stop: () => void;

  function setVisibility(state: DocumentVisibilityState) {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    document.dispatchEvent(new Event("visibilitychange"));
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    live = new LiveUpdates(handlers);
    stop = live.start();
  });

  afterEach(() => stop());

  it("passes events on and asks to read everything after connecting", () => {
    FakeEventSource.last.connect();
    FakeEventSource.last.send(shotEvent(shotView()));

    expect(handlers.onConnected).toHaveBeenCalledTimes(1);
    expect(handlers.onEvent).toHaveBeenCalledWith(shotEvent(shotView()));
  });

  it("opens a new stream after a final failure, waiting longer each time", () => {
    FakeEventSource.last.fail(true);
    expect(live.isConnected()).toBe(false);

    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.all).toHaveLength(2);

    FakeEventSource.last.fail(true);
    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.all).toHaveLength(2);
    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.all).toHaveLength(3);

    FakeEventSource.last.connect();
    expect(live.isConnected()).toBe(true);
    expect(handlers.onConnected).toHaveBeenCalledTimes(1);
  });

  it("leaves a temporary failure to the browser", () => {
    FakeEventSource.last.fail(false);
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.all).toHaveLength(1);
  });

  it("closes in a hidden tab, and reopens and reads again on return", () => {
    FakeEventSource.last.connect();

    setVisibility("hidden");
    expect(FakeEventSource.last.readyState).toBe(FakeEventSource.CLOSED);
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.all).toHaveLength(1);

    setVisibility("visible");
    FakeEventSource.last.connect();
    expect(FakeEventSource.all).toHaveLength(2);
    expect(handlers.onConnected).toHaveBeenCalledTimes(2);
  });

  it("does not reopen in a hidden tab", () => {
    FakeEventSource.last.fail(true);
    setVisibility("hidden");
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.all).toHaveLength(1);
  });

  it("reads everything when an event cannot be understood", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    FakeEventSource.last.dispatchEvent(new MessageEvent("shot.updated", { data: "{" }));

    expect(handlers.onEvent).not.toHaveBeenCalled();
    expect(handlers.onConnected).toHaveBeenCalledTimes(1);
  });
});
