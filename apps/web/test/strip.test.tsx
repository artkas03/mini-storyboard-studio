// @vitest-environment jsdom
import type { ShotView } from "@storyboard/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { createQueryClient } from "../src/store/queries.ts";
import {
  apiError,
  baseRoutes,
  deferred,
  fakeServer,
  json,
  sceneDetail,
  shotView,
  stubBrowser,
  stubPictures,
  take,
} from "./fakes.ts";

const GENERATE = "POST /api/shots/shot-1/takes";
const scrollIntoView = vi.fn();

async function open(shot: Partial<ShotView>, routes: Parameters<typeof fakeServer>[0] = {}) {
  const server = fakeServer({
    ...baseRoutes,
    "GET /api/scenes/scene-1": [() => json(sceneDetail("ready", { shots: [shotView(shot)] }))],
    ...routes,
  });
  window.history.replaceState(null, "", "/scenes/scene-1");
  render(<App client={createQueryClient()} />);
  await screen.findAllByRole("article");

  return server;
}

const strip = () => within(screen.getByRole("group", { name: "Шоти сцени за тривалістю" }));
const bar = () => within(screen.getByRole("heading", { level: 1 }).parentElement as HTMLElement);
const names = () => strip().getAllByRole("button").map((b) => b.getAttribute("aria-label"));
const done = take("a", "done");

beforeEach(() => {
  stubBrowser();
  stubPictures("cached");
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each<[string, Partial<ShotView>, string]>([
  ["a new shot", {}, "Згенерувати, шот 1"],
  ["a finished one", { takes: [done] }, "Згенерувати ще раз, шот 1"],
  ["a failed one", { takes: [take("a", "error")] }, "Згенерувати ще раз, шот 1"],
])("offers to generate %s right after its segment", async (_, shot, label) => {
  await open(shot);
  expect(names()).toEqual([expect.stringMatching(/^Шот 1, 3 с/), label]);
});

it.each<[string, Partial<ShotView>]>([
  ["approved", { takes: [done], approvedTakeId: "a" }],
  ["waiting", { takes: [take("a", "queued")] }],
  ["running", { takes: [take("a", "generating")] }],
  ["blocked", { issues: [{ code: "line_too_long", message: "Репліка задовга" }] }],
])("offers nothing for a shot that is %s", async (_, shot) => {
  await open(shot);
  expect(names()).toHaveLength(1);
});

it("starts one take on a double click and does not scroll", async () => {
  const answer = deferred<Response>();
  const server = await open({ takes: [done] }, { [GENERATE]: [() => answer.promise] });

  fireEvent.click(strip().getByRole("button", { name: /^Згенерувати/ }), { detail: 1 });
  await waitFor(() => expect(names()).toEqual([expect.stringContaining("у черзі")]));
  // The button is gone, so the browser gives the second click to the segment under it.
  fireEvent.click(strip().getByRole("button"), { detail: 2 });

  expect(server.count(GENERATE)).toBe(1);
  expect(scrollIntoView).not.toHaveBeenCalled();

  fireEvent.click(strip().getByRole("button"), { detail: 1 });
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
});

it("shows a refusal on the card, as its own button does", async () => {
  await open({ takes: [done] }, { [GENERATE]: [() => apiError(409, "Шот уже генерується.")] });

  fireEvent.click(strip().getByRole("button", { name: /^Згенерувати/ }));
  expect(await within(screen.getByRole("article")).findByText("Шот уже генерується.")).toBeTruthy();
});

it("puts each shot at its second and tells its duration and the total", async () => {
  const shots = [
    shotView({ id: "shot-1", n: 1, duration: 3.5 }),
    shotView({ id: "shot-2", n: 2, duration: 6.5 }),
  ];
  await open({}, {
    "GET /api/scenes/scene-1": [() => json(sceneDetail("ready", { shots }))],
  });

  const segments = strip().getAllByRole("button", { name: /^Шот/ });
  expect(segments.map((button) => button.getAttribute("aria-label"))).toEqual([
    expect.stringMatching(/^Шот 1, 3,5 с/),
    expect.stringMatching(/^Шот 2, 6,5 с/),
  ]);
  const cells = segments.map((button) => button.closest<HTMLElement>(".strip-cell"));
  expect(cells.map((cell) => [cell?.style.left, cell?.style.width])).toEqual([
    ["0%", "35%"],
    ["35%", "65%"],
  ]);
  // Shown by CSS on hover and focus.
  expect(cells.map((cell) => cell?.querySelector(".strip-segment + .strip-time")?.textContent)).toEqual(
    ["3,5 с", "6,5 с"],
  );
  expect(bar().getByRole("img", { name: "Тривалість сцени 10 с" }).textContent).toBe("10 с");
});

it.each([
  [0, "0/2 затверджено", "0 з 2 шотів затверджено"],
  [1, "1/2 затверджено", "1 з 2 шотів затверджено"],
  [2, "2/2 затверджено", "Усі шоти затверджено: 2"],
])("counts %i approved with the mark of the strip and the cards", async (count, text, label) => {
  const shots = ["shot-1", "shot-2"].map((id, index) =>
    shotView({ id, n: index + 1, takes: [done], approvedTakeId: index < count ? "a" : null }),
  );
  await open({}, { "GET /api/scenes/scene-1": [() => json(sceneDetail("ready", { shots }))] });

  const progress = bar().getByRole("img", { name: label });
  expect([...progress.children].map((part) => part.textContent).join(" ")).toBe(text);
  expect(progress.title).toBe(label);
  expect(progress.classList.contains("text-approved")).toBe(count === 2);

  const mark = progress.querySelector("svg")?.outerHTML;
  expect(mark).toContain("text-approved");
  const marks = [...document.querySelectorAll("article header svg, .strip-segment svg, .node svg")]
    .filter((icon) => icon.outerHTML === mark);
  // The cut, and for each approved shot its card and its segment.
  expect(marks).toHaveLength(1 + 2 * count);
});
