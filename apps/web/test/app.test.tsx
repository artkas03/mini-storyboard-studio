// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { createQueryClient } from "../src/store/queries.ts";
import {
  apiError,
  baseRoutes,
  FakeEventSource,
  fakeServer,
  json,
  sceneDetail,
  shotView,
  stubBrowser,
} from "./fakes.ts";

const SCENE = "GET /api/scenes/scene-1";
const RETRY = "POST /api/scenes/scene-1/breakdown";
const CREATE = "POST /api/scenes";

const failed = () => json(sceneDetail("failed"));
const processing = () => json(sceneDetail("processing"));
const ready = () => json(sceneDetail("ready", { shots: [shotView()] }));

function open(path: string, routes: Parameters<typeof fakeServer>[0] = {}) {
  const server = fakeServer({ ...baseRoutes, ...routes });
  window.history.replaceState(null, "", path);
  render(<App client={createQueryClient()} />);

  return server;
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const sceneField = () => screen.getByLabelText<HTMLTextAreaElement>("Сцена");

beforeEach(() => {
  stubBrowser();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Everything that gives the page its places, so that a ready scene moves nothing. */
const frame = () =>
  ["header", ".ruler", ".board-grid", ".board-grid > .node", ".board + *"].map((selector) => {
    const element = document.querySelector(`main ${selector}`);
    return [selector, element?.className, element?.parentElement?.className];
  });

it("goes from the text to the board, and Back returns to the form", async () => {
  const server = open("/new", { [CREATE]: [processing], [SCENE]: [processing, ready] });
  expect(button("Розбити на шоти").disabled).toBe(true);

  fireEvent.change(sceneField(), { target: { value: "INT. ROOFTOP" } });
  fireEvent.click(button("Розбити на шоти"));
  expect(await screen.findByText("Розбиваємо на шоти")).toBeTruthy();
  expect(server.bodies(CREATE)).toEqual([{ sourceText: "INT. ROOFTOP" }]);
  expect(window.location.pathname).toBe("/scenes/scene-1");
  await waitFor(() => expect(server.count(SCENE)).toBe(1));
  const waitingFrame = frame();
  expect(waitingFrame.every(([, own]) => own)).toBe(true);

  const { scene } = sceneDetail("ready");
  const data = { sceneId: scene.id, scene, progress: { approved: 0, total: 1 }, archivedCount: 0 };
  act(() => FakeEventSource.last.send({ type: "scene.updated", data }));
  expect(await screen.findByRole("article")).toBeTruthy();
  expect(frame()).toEqual(waitingFrame);

  act(() => window.history.back());
  expect(await screen.findByRole("heading", { name: "Нова сцена" })).toBeTruthy();
});

it("keeps the text when the scene could not be created", async () => {
  open("/new", { [CREATE]: [() => apiError(500, "Помилка сервера.")] });

  fireEvent.change(sceneField(), { target: { value: "INT. ROOFTOP" } });
  fireEvent.click(button("Розбити на шоти"));

  expect(await screen.findByText("Помилка сервера.")).toBeTruthy();
  expect(sceneField().value).toBe("INT. ROOFTOP");
});

it("warns about a missing key before the first try", async () => {
  const health = { status: "ok", llm: { configured: false } };
  open("/new", { "GET /api/health": [() => json(health)] });
  expect(await screen.findByText("Немає ключа Gemini")).toBeTruthy();
});

it("explains a failed breakdown and retries the stored scene", async () => {
  const server = open("/scenes/scene-1", {
    [SCENE]: [failed, processing],
    [RETRY]: [() => json(sceneDetail("processing"), 202)],
  });

  expect(await screen.findByText("Gemini зараз перевантажений.")).toBeTruthy();
  expect(button("Розбити на шоти").disabled).toBe(true);

  fireEvent.click(button("Спробувати ще раз"));
  expect(await screen.findByText("Розбиваємо на шоти")).toBeTruthy();
  expect(server.count(CREATE)).toBe(0);
});

it("does not retry the old text after it was edited", async () => {
  open("/scenes/scene-1", { [SCENE]: [failed] });
  await screen.findByText("Gemini зараз перевантажений.");
  const old = sceneField().value;

  fireEvent.change(sceneField(), { target: { value: `${old} She sits.` } });
  expect(button("Спробувати ще раз").disabled).toBe(true);
  expect(button("Розбити на шоти").disabled).toBe(false);

  fireEvent.change(sceneField(), { target: { value: old } });
  expect(button("Спробувати ще раз").disabled).toBe(false);
});

it.each([
  ["missing_key", "Додайте"],
  ["invalid_key", "Перевірте"],
] as const)("says what to do about the key: %s", async (breakdownErrorCode, advice) => {
  const detail = sceneDetail("failed");
  const scene = { ...detail.scene, breakdownErrorCode };
  open("/scenes/scene-1", { [SCENE]: [() => json({ ...detail, scene })] });
  expect((await screen.findAllByRole("alert"))[0]?.textContent).toContain(`${advice} GEMINI_API_KEY`);
});

it("counts a retried breakdown from its own start, in every tab", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-29T10:10:05.000Z") });
  const startedAt = (breakdownStartedAt: string | null) => {
    const detail = sceneDetail("processing");
    return json({ ...detail, scene: { ...detail.scene, breakdownStartedAt } });
  };

  open("/scenes/scene-1", { [SCENE]: [() => startedAt("2026-12-29T10:10:00.000Z")] });
  expect(await screen.findByText("0:05")).toBeTruthy();
  cleanup();

  // Split before the server stored the start.
  open("/scenes/scene-1", { [SCENE]: [() => startedAt(null)] });
  expect(await screen.findByText("10:05")).toBeTruthy();
});

it("says how long a breakdown takes, and after a minute that it takes longer, in one place", async () => {
  vi.useFakeTimers({
    toFake: ["Date", "setInterval", "clearInterval"],
    now: Date.parse("2026-12-29T10:00:58.000Z"),
  });
  const detail = sceneDetail("processing");
  const scene = { ...detail.scene, breakdownStartedAt: "2026-12-29T10:00:00.000Z" };
  open("/scenes/scene-1", { [SCENE]: [() => json({ ...detail, scene })] });

  const note = await screen.findByText(/^Зазвичай до хвилини/);
  const { className } = note;
  expect(note.getAttribute("role")).toBe("status");
  const changes: string[] = [];
  const observer = new MutationObserver(() => changes.push(note.textContent));
  observer.observe(note, { childList: true, characterData: true, subtree: true });

  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(note.textContent).toMatch(/^Зазвичай/);
  for (let second = 0; second < 5; second++) await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByText("1:04")).toBeTruthy();
  // The same element, changed once: a screen reader says it once.
  expect(changes).toEqual([expect.stringMatching(/^Триває довше/)]);
  expect(note.isConnected && note.className).toBe(className);
});

it("explains an address without a scene", async () => {
  open("/scenes/scene-1", { [SCENE]: [() => apiError(404, "Сцену не знайдено.")] });
  expect(await screen.findByRole("heading", { name: "Сцену не знайдено" })).toBeTruthy();
});

it("reads the scene again when the stream connects", async () => {
  const server = open("/scenes/scene-1", { [SCENE]: [ready] });
  await screen.findByRole("article");
  const before = server.count(SCENE);

  act(() => FakeEventSource.last.connect());
  await waitFor(() => expect(server.count(SCENE)).toBe(before + 1));
});
