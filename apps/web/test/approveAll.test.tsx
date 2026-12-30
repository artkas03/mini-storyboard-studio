// @vitest-environment jsdom
import type { ApprovalSkipReason, SceneDetail, ShotView } from "@storyboard/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { navigate, newScenePath } from "../src/lib/route.ts";
import { createQueryClient } from "../src/store/queries.ts";
import { TEXTS } from "../src/texts.ts";
import {
  apiError,
  baseRoutes,
  deferred,
  fakeServer,
  json,
  model,
  sceneDetail,
  shotView,
  stubBrowser,
  stubPictures,
  take,
} from "./fakes.ts";

const SCENE = "GET /api/scenes/scene-1";
const APPROVE = "POST /api/scenes/scene-1/approvals";
const UNDO = "POST /api/scenes/scene-1/approvals/undo";

const shot = (n: number, overrides: Partial<ShotView> = {}) =>
  shotView({ id: `shot-${n}`, n, takes: [take(`t${n}`, "done")], ...overrides });
const pair = (n: number, takeId = `t${n}`) => ({ shotId: `shot-${n}`, takeId });
const skipped = (n: number, reason: ApprovalSkipReason) => ({ ...pair(n), reason });
const approved = (n: number) => shot(n, { approvedTakeId: `t${n}` });

async function open(shots: ShotView[], routes: Parameters<typeof fakeServer>[0] = {}) {
  const server = fakeServer({
    ...baseRoutes,
    [SCENE]: [() => json(sceneDetail("ready", { shots }))],
    ...routes,
  });
  window.history.replaceState(null, "", "/scenes/scene-1");
  render(<App client={createQueryClient()} />);
  await screen.findAllByRole("article");

  return server;
}

const NAME = /^Затвердити всі показані дублі, шотів: /;
const all = () => screen.getByRole("button", { name: NAME });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  stubBrowser();
  stubPictures("cached");
  localStorage.clear();
});

afterEach(() => {
  for (const button of screen.queryAllByRole("button", { name: "Закрити сповіщення" })) {
    fireEvent.click(button);
  }
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("sends exactly the takes that the cards show, and only those that a card would approve", async () => {
  const two = [take("old", "done"), take("new", "done")];
  const server = await open(
    [
      shot(1, { takes: two }),
      shot(2, { takes: two.map((t) => ({ ...t, id: `2-${t.id}` })) }),
      approved(3),
      shot(4, { version: 2 }),
      shot(5, { takes: [take("t5", "error")] }),
      shot(6, { issues: [{ code: "line_too_long", message: "Репліка задовга" }] }),
      shot(7, { takes: [] }),
    ],
    { [APPROVE]: [() => json({ approved: [], skipped: [] })] },
  );
  const first = within(screen.getAllByRole("article")[0] as HTMLElement);
  fireEvent.click(first.getByRole("button", { name: "Дубль 1" }));

  expect(all().getAttribute("aria-label")).toBe("Затвердити всі показані дублі, шотів: 2");
  fireEvent.click(all());
  await waitFor(() =>
    expect(server.bodies(APPROVE)).toEqual([{ approvals: [pair(1, "old"), pair(2, "2-new")] }]),
  );
});

it("keeps each card on the take it showed, after the approval and after its undo", async () => {
  const takes = [take("old", "done"), take("new", "done")];
  let approvedTakeId: string | null = null;
  const scene = () => json(sceneDetail("ready", { shots: [shot(1, { takes, approvedTakeId })] }));
  await open([], {
    [SCENE]: [scene],
    [APPROVE]: [
      () => {
        approvedTakeId = "old";
        return json({ approved: [pair(1, "old")], skipped: [] });
      },
    ],
    [UNDO]: [
      () => {
        approvedTakeId = null;
        return json({ shotIds: ["shot-1"] });
      },
    ],
  });
  const pressed = () => screen.getByRole("button", { name: /^Дубль/, pressed: true }).title;
  press("Дубль 1");
  fireEvent.click(all());
  await waitFor(() => expect(pressed()).toBe("Дубль 1, затверджений"));

  fireEvent.click(await screen.findByRole("button", { name: TEXTS.approveAll.undo }));
  await waitFor(() => expect(pressed()).toBe("Дубль 1"));
});

it.each<[string, Partial<ShotView>]>([
  ["failed last time", { takes: [take("good", "done"), take("bad", "error")] }],
  [
    "failed before its look was changed back",
    { version: 2, takes: [take("good", "done", { shotVersion: 2 }), take("bad", "error")] },
  ],
  ["is generating", { takes: [take("good", "done"), take("next", "generating")] }],
  ["is waiting", { takes: [take("good", "done"), take("next", "queued")] }],
  ["is outdated", { version: 2, takes: [take("good", "done")] }],
  ["has no picture", { takes: [] }],
])("leaves out a shot that %s", async (_, overrides) => {
  await open([shot(1, overrides), shot(2)]);
  expect(all().getAttribute("aria-label")).toBe("Затвердити всі показані дублі, шотів: 1");
});

it("does not count a picture that is not loaded, as its card does not", async () => {
  stubPictures("manual");
  // Another address, because a loaded picture is remembered.
  await open([shot(1, { takes: [take("slow-1", "done")] })]);
  expect(screen.queryByRole("button", { name: NAME })).toBeNull();
  for (const image of document.querySelectorAll("article img")) fireEvent.load(image);
  expect(all()).toBeTruthy();
});

it("sends one request on a double click, then offers one undo that works from another page", async () => {
  const answer = deferred<Response>();
  const scene = (shots: ShotView[]) => () => json(sceneDetail("ready", { shots }));
  const server = await open([shot(1), shot(2)], {
    [SCENE]: [scene([shot(1), shot(2)]), scene([approved(1), approved(2)])],
    [APPROVE]: [() => answer.promise],
    [UNDO]: [() => json({ shotIds: ["shot-1", "shot-2"] })],
  });
  fireEvent.click(all());
  fireEvent.click(all(), { detail: 2 });
  await waitFor(() => expect(all().getAttribute("aria-busy")).toBe("true"));
  answer.resolve(json({ approved: [pair(1), pair(2)], skipped: [] }));

  await screen.findByText("Затверджено 2 шоти");
  expect(screen.queryByRole("button", { name: NAME })).toBeNull();
  expect(server.count(APPROVE)).toBe(1);

  act(() => navigate(newScenePath));
  const undo = await screen.findByRole("button", { name: "Скасувати" });
  fireEvent.click(undo);
  fireEvent.click(undo);
  await waitFor(() => expect(screen.queryByText("Затверджено 2 шоти")).toBeNull());
  expect(server.bodies(UNDO)).toEqual([{ approvals: [pair(1), pair(2)] }]);
});

it("tells how many were skipped, and undoes only the approved ones", async () => {
  const server = await open([shot(1), shot(2)], {
    [APPROVE]: [() => json({ approved: [pair(1)], skipped: [skipped(2, "stale")] })],
    [UNDO]: [() => json({ shotIds: ["shot-1"] })],
  });
  fireEvent.click(all());
  await screen.findByText("Затверджено 1 із 2");
  press("Скасувати");
  await waitFor(() => expect(server.bodies(UNDO)).toEqual([{ approvals: [pair(1)] }]));
});

it("says why nothing was approved, without an undo", async () => {
  await open([shot(1)], {
    [APPROVE]: [() => json({ approved: [], skipped: [skipped(1, "already_approved")] })],
  });
  fireEvent.click(all());
  const news = await screen.findByText("Ці шоти вже затверджено");
  expect(news.closest<HTMLElement>("[data-kind]")?.dataset.kind).toBe("info");
  expect(screen.queryByRole("button", { name: "Скасувати" })).toBeNull();
});

it("shows an error and can be pressed again", async () => {
  await open([shot(1)], { [APPROVE]: [() => apiError(404, "Сцену не знайдено")] });
  fireEvent.click(all());
  expect((await screen.findByRole("alert")).textContent).toContain("Сцену не знайдено");
  await waitFor(() => expect(all().getAttribute("aria-busy")).toBe("false"));
});

it("counts shots in Ukrainian", () => {
  const { approvedAll } = TEXTS.approveAll;
  expect([1, 2, 5, 11, 21, 22].map(approvedAll)).toEqual([
    "Затверджено 1 шот",
    "Затверджено 2 шоти",
    "Затверджено 5 шотів",
    "Затверджено 11 шотів",
    "Затверджено 21 шот",
    "Затверджено 22 шоти",
  ]);
});

describe("a scene split by the reserve model", () => {
  const split = (breakdownModel: SceneDetail["scene"]["breakdownModel"]) => {
    const detail = sceneDetail("ready", { shots: [shot(1)] });
    return () => json({ ...detail, scene: { ...detail.scene, breakdownModel } });
  };
  const NOTE = /^Розбито запасною моделлю/;

  it("shows the name first, then the title from the list", async () => {
    const list = deferred<Response>();
    await open([], {
      [SCENE]: [split({ name: "gemini-pro", isReserve: true })],
      "GET /api/models": [() => list.promise],
    });
    const note = screen.getByText(NOTE);
    expect(note.textContent).toBe("Розбито запасною моделлю: gemini-pro");
    list.resolve(json([{ ...model("pro", "Smart"), name: "gemini-pro" }]));
    await waitFor(() => expect(note.textContent).toBe("Розбито запасною моделлю: Smart"));
    expect(note.title).toBe("gemini-pro");
  });

  it.each([null, { name: "gemini-pro", isReserve: false }])("says nothing for %o", async (by) => {
    await open([], { [SCENE]: [split(by)] });
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});
