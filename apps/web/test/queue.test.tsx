// @vitest-environment jsdom
import type { Queue, QueueItem } from "@storyboard/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { createQueryClient } from "../src/store/queries.ts";
import { withMove } from "../src/store/useQueue.ts";
import {
  apiError,
  baseRoutes,
  deferred,
  FakeEventSource,
  fakeServer,
  json,
  sceneDetail,
  shotView,
  stubBrowser,
  stubDragging,
} from "./fakes.ts";

const item = (id: string, status: QueueItem["status"] = "queued"): QueueItem => ({
  takeId: id,
  shotId: `shot-${id}`,
  shotN: id.charCodeAt(0) - 96,
  sceneId: id === "d" ? "scene-2" : "scene-1",
  sceneTitle: id === "d" ? "INT. BAR" : "INT. ROOFTOP",
  status,
  startedAt: status === "generating" ? "2026-12-29T10:00:00.000Z" : null,
});

/** The first take is running, the others wait. */
const queue = (ids: string): Queue => ({
  items: [...ids].map((id, index) => item(id, index === 0 ? "generating" : "queued")),
});

const MOVE_B = "POST /api/takes/b/move";
const MOVE_D = "POST /api/takes/d/move";

async function open(routes: Parameters<typeof fakeServer>[0] = {}) {
  const server = fakeServer({
    ...baseRoutes,
    "GET /api/scenes/scene-1": [() => json(sceneDetail("ready", { shots: [shotView()] }))],
    "GET /api/queue": [() => json(queue("abcd"))],
    ...routes,
  });
  window.history.replaceState(null, "", "/scenes/scene-1");
  render(<App client={createQueryClient()} />);
  await waitFor(() => expect(order()).toBe("bcd"));
  act(() => FakeEventSource.last.connect());
  await waitFor(() => expect(server.count("GET /api/queue")).toBe(2));

  return server;
}

const panel = () => screen.getByRole("complementary", { name: "Черга" });
const handles = () => within(panel()).queryAllByRole("button", { name: /^Перемістити/ });
/** The library leaves an invisible copy on the place of the lifted row. */
const order = () =>
  handles()
    .filter((handle) => !handle.closest("[data-dnd-placeholder]"))
    .map((handle) => letterOf(handle.getAttribute("aria-label")))
    .join("");
const letterOf = (label: string | null) =>
  String.fromCharCode(96 + Number(label?.match(/Шот (\d+)/)?.[1]));

const handle = (id: string) => {
  const found = handles().find((h) => letterOf(h.getAttribute("aria-label")) === id);
  if (!found) throw new Error(`No handle of ${id}`);
  return found;
};

const isLifted = () => panel().querySelector("[data-dragging]") !== null;
const key = (code: string) =>
  fireEvent.keyDown(document.activeElement ?? document, {
    code,
    key: code === "Space" ? " " : code,
  });

async function lift(id: string) {
  handle(id).focus();
  key("Space");
  await waitFor(() => expect(isLifted()).toBe(true));
}

async function moveBy(code: "ArrowUp" | "ArrowDown", expected: string) {
  key(code);
  await waitFor(() => expect(order()).toBe(expected));
}

const send = (data: Queue) =>
  act(() => FakeEventSource.last.send({ type: "queue.updated", data }));

beforeEach(() => {
  stubBrowser();
  stubDragging();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("applies a move by the rule of the server", () => {
  const ids = (afterTakeId: string | null, takeId = "b") =>
    withMove(queue("abcd"), { takeId, afterTakeId }).items.map((i) => i.takeId).join("");

  expect(ids("d")).toBe("acdb");
  expect(ids("c")).toBe("acbd");
  expect(ids(null, "d")).toBe("adbc");
  expect(ids("a", "d")).toBe("adbc");
  expect(ids("d", "a")).toBe("abcd");
});

it("gives a handle only to waiting takes", async () => {
  await open();
  expect(handles()).toHaveLength(3);
  expect(within(panel()).getByRole("button", { name: /Шот 1/ })).toBeTruthy();
});

it("moves with the pointer, across scenes, and shows the new order at once", async () => {
  const answer = deferred<Response>();
  const server = await open({ [MOVE_B]: [() => answer.promise] });

  const at = (clientY: number) => ({
    clientX: 5,
    clientY,
    pointerId: 1,
    isPrimary: true,
    pointerType: "mouse",
  });
  fireEvent.pointerDown(handle("b"), { ...at(10), button: 0 });
  await waitFor(() => expect(isLifted()).toBe(true));
  fireEvent.pointerMove(document.body, at(95));
  await waitFor(() => expect(order()).toBe("cdb"));
  fireEvent.pointerUp(document.body, at(95));

  await waitFor(() => expect(server.bodies(MOVE_B)).toEqual([{ afterTakeId: "d" }]));
  await waitFor(() => expect(isLifted()).toBe(false));
  expect(order()).toBe("cdb");

  // The neighbour has started meanwhile, so the server put the take first.
  answer.resolve(json({ items: [item("d", "generating"), item("b"), item("c")] }));
  await waitFor(() => expect(order()).toBe("bc"));
});

it("moves with the keyboard and tells the place", async () => {
  const server = await open({ [MOVE_D]: [() => json(queue("adbc"))] });

  await lift("d");
  await moveBy("ArrowUp", "bdc");
  expect(screen.getByText("Шот 4, INT. BAR: місце 2")).toBeTruthy();
  await moveBy("ArrowUp", "dbc");
  key("ArrowUp");
  key("Space");

  await waitFor(() => expect(server.bodies(MOVE_D)).toEqual([{ afterTakeId: null }]));
  expect(order()).toBe("dbc");
});

it("sends nothing after Escape or a return to the same place", async () => {
  const server = await open();

  await lift("b");
  await moveBy("ArrowDown", "cbd");
  key("Escape");
  await waitFor(() => expect(order()).toBe("bcd"));
  await waitFor(() => expect(isLifted()).toBe(false));

  await lift("b");
  await moveBy("ArrowDown", "cbd");
  await moveBy("ArrowUp", "bcd");
  key("Space");
  await waitFor(() => expect(isLifted()).toBe(false));
  expect(server.calls.filter(({ route }) => route.endsWith("/move"))).toEqual([]);
});

it("puts the row back and tells why when the server refuses", async () => {
  const answer = deferred<Response>();
  await open({ [MOVE_B]: [() => answer.promise] });

  await lift("b");
  await moveBy("ArrowDown", "cbd");
  key("Space");
  await waitFor(() => expect(isLifted()).toBe(false));
  expect(order()).toBe("cbd");

  answer.resolve(apiError(409, "Цей дубль уже не чекає в черзі."));
  expect((await screen.findByRole("alert")).textContent).toBe("Цей дубль уже не чекає в черзі.");
  await waitFor(() => expect(order()).toBe("bcd"));
});

it("keeps the held row and the order when an event comes during a drag", async () => {
  const server = await open({ [MOVE_B]: [() => json(queue("adcb"))] });

  await lift("b");
  await moveBy("ArrowDown", "cbd");
  send(queue("adcb"));
  expect(order()).toBe("cbd");
  expect(isLifted()).toBe(true);

  key("Space");
  await waitFor(() => expect(server.bodies(MOVE_B)).toEqual([{ afterTakeId: "c" }]));
  await waitFor(() => expect(order()).toBe("dcb"));
});

it.each([
  ["starts", { items: [item("a", "generating"), item("b", "generating"), item("c")] }, "генерується"],
  ["disappears", queue("ac"), "уже не в черзі"],
])("ends the drag with a reason when the held take %s", async (_, next, reason) => {
  const server = await open();

  await lift("b");
  send(next);
  await waitFor(() => expect(isLifted()).toBe(false));
  expect(screen.getByText(new RegExp(`^Шот 2 .*${reason}`))).toBeTruthy();
  // The library releases the row and ends the drag in two renders.
  await waitFor(() => expect(order()).toBe("c"));
  expect(server.calls.filter(({ route }) => route.endsWith("/move"))).toEqual([]);
});

it("keeps the shown order after two quick moves, whatever comes first", async () => {
  const [first, second] = [deferred<Response>(), deferred<Response>()];
  const reread = deferred<Response>();
  const server = await open({
    [MOVE_B]: [() => first.promise],
    [MOVE_D]: [() => second.promise],
    "GET /api/queue": [() => json(queue("abcd")), () => json(queue("abcd")), () => reread.promise],
  });

  await lift("b");
  await moveBy("ArrowDown", "cbd");
  key("Space");
  await waitFor(() => expect(isLifted()).toBe(false));
  await lift("d");
  await moveBy("ArrowUp", "cdb");
  key("Space");
  await waitFor(() => expect(isLifted()).toBe(false));
  expect(server.count(MOVE_D)).toBe(0);

  first.resolve(json(queue("acbd")));
  await waitFor(() => expect(server.bodies(MOVE_D)).toEqual([{ afterTakeId: "c" }]));
  expect(order()).toBe("cdb");

  // An event about the first move, late.
  send(queue("acbd"));
  expect(order()).toBe("cdb");
  second.resolve(json(queue("acdb")));
  await waitFor(() => expect(server.count("GET /api/queue")).toBe(3));
  expect(order()).toBe("cdb");
  reread.resolve(json(queue("acdb")));
  await waitFor(() => expect(order()).toBe("cdb"));
});
