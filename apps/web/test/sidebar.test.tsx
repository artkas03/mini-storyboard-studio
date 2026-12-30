// @vitest-environment jsdom
import type { SceneListItem } from "@storyboard/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { createQueryClient } from "../src/store/queries.ts";
import {
  apiError,
  baseRoutes,
  deferred,
  FakeEventSource,
  FakeIntersectionObserver,
  fakeServer,
  json,
  sceneDetail,
  sceneItem,
  sceneList,
  shotView,
  stubBrowser,
} from "./fakes.ts";

const LIST = "GET /api/scenes?archived=false";
const ARCHIVE = "GET /api/scenes?archived=true";
const NEXT = `${LIST}&cursor=next`;
const ready = (id: string) => () => json(sceneDetail("ready", { id, shots: [shotView()] }));

const now = Date.now();
const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString();
const a = sceneItem("a", { createdAt: daysAgo(0) });
const b = sceneItem("b", { createdAt: daysAgo(1) });
const c = sceneItem("c", { createdAt: daysAgo(2) });
const archived = (scene: SceneListItem) => ({ ...scene, archivedAt: daysAgo(0) });
const asScene = (item: SceneListItem) => {
  const { progress: _, ...scene } = item;
  return { ...scene, sourceText: "INT. ROOFTOP" };
};

const all = () => json(sceneList([a, b, c]));

async function open(routes: Parameters<typeof fakeServer>[0] = {}, path = "/new") {
  const server = fakeServer({ ...baseRoutes, [LIST]: [all], ...routes });
  window.history.replaceState(null, "", path);
  render(<App client={createQueryClient()} />);

  return server;
}

const list = () => within(screen.getByRole("region", { name: /^(Сцени за днями|Архів сцен)$/ }));
const titles = () => list().queryAllByRole("link").map((link) => link.title.split("\n")[0]);
const shows = (...expected: string[]) => waitFor(() => expect(titles()).toEqual(expected));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

async function choose(scene: string, item: string) {
  fireEvent.keyDown(screen.getByRole("button", { name: `Дії зі сценою Scene ${scene}` }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

function updated(item: SceneListItem, archivedCount = 0) {
  const data = { sceneId: item.id, scene: asScene(item), progress: item.progress, archivedCount };
  act(() => FakeEventSource.last.send({ type: "scene.updated", data }));
}

function deleted(sceneId: string) {
  const data = { sceneId, archivedCount: 0 };
  act(() => FakeEventSource.last.send({ type: "scene.deleted", data }));
}

beforeEach(() => {
  stubBrowser();
  localStorage.setItem("sidebar-rail", "false");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

it("tells two scenes with the same title apart by the time", async () => {
  const at = (id: string, hours: number, minutes: number) => {
    const createdAt = new Date(2026, 11, 29, hours, minutes).toISOString();
    return sceneItem(id, { title: "INT. BAR", createdAt });
  };
  await open({ [LIST]: [() => json(sceneList([at("new", 20, 51), at("old", 9, 5)]))] });
  await shows("INT. BAR", "INT. BAR");

  const links = list().getAllByRole("link");
  expect(links.map((link) => link.title)).toEqual([
    "INT. BAR\nСтворено о 20:51",
    "INT. BAR\nСтворено о 09:05",
  ]);
  expect(links.map((link) => link.getAttribute("aria-description"))).toEqual([
    "Створено о 20:51",
    "Створено о 09:05",
  ]);
});

describe("first page", () => {
  it("opens the newest scene", async () => {
    await open({ "GET /api/scenes/a": [ready("a")] }, "/");
    expect(await screen.findByRole("article")).toBeTruthy();
    expect(window.location.pathname).toBe("/scenes/a");
  });

  it("offers a new scene when there are none", async () => {
    await open({ [LIST]: [() => json(sceneList([]))] }, "/");
    expect(await screen.findByRole("heading", { name: "Нова сцена" })).toBeTruthy();
    expect(window.location.pathname).toBe("/new");
  });
});

describe("pages", () => {
  const first = () => json(sceneList([a, b], { nextCursor: "next" }));
  const last = () => json(sceneList([c]));

  it("counts a day only when all of it is loaded, and loads more when the end is near", async () => {
    const server = await open({ [LIST]: [first], [NEXT]: [last] });
    await shows("Scene a", "Scene b");
    expect(screen.getByRole("button", { name: /^Сьогодні/ }).textContent).toMatch(/1$/);
    expect(screen.getByRole("button", { name: /^Вчора/ }).textContent).not.toMatch(/\d$/);
    expect(server.count(NEXT)).toBe(0);

    FakeIntersectionObserver.setInView(true);
    await shows("Scene a", "Scene b", "Scene c");
    expect(screen.getByRole("button", { name: /^Вчора/ }).textContent).toMatch(/1$/);
    expect(server.count(NEXT)).toBe(1);
  });

  /** One day over three pages, then an older day. */
  function longDay(): Record<string, (() => Response | Promise<Response>)[]> {
    const page = (id: string, nextCursor: string | null, scene = a) => () =>
      json(sceneList([{ ...scene, id, title: `Scene ${id}` }], { nextCursor }));

    return {
      [LIST]: [page("z", "2")],
      [`${LIST}&cursor=2`]: [page("y", "3")],
      [`${LIST}&cursor=3`]: [page("x", "4")],
      [`${LIST}&cursor=4`]: [page("old", null, c)],
    };
  }

  it("reaches the older days behind a collapsed one, one page at a time", async () => {
    const third = deferred<Response>();
    const routes = longDay();
    const server = await open({ ...routes, [`${LIST}&cursor=3`]: [() => third.promise] });
    await shows("Scene z");

    FakeIntersectionObserver.setInView(true);
    press(/^Сьогодні/);
    await waitFor(() => expect(server.count(`${LIST}&cursor=3`)).toBe(1));
    expect(list().getByRole("img", { name: "Завантажуємо сцени" })).toBeTruthy();
    expect(server.count(`${LIST}&cursor=4`)).toBe(0);

    third.resolve(json(sceneList([{ ...a, id: "x" }], { nextCursor: "4" })));
    await shows("Scene old");
    expect(screen.getByRole("button", { name: /^Сьогодні/ }).textContent).toMatch(/3$/);
    expect(screen.getByRole("button", { name: /^Сьогодні/ }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    await waitFor(() =>
      expect(list().queryByRole("img", { name: "Завантажуємо сцени" })).toBeNull(),
    );
  });

  it("stops at the end when every day is collapsed", async () => {
    const server = await open({ [LIST]: [first], [NEXT]: [last] });
    await shows("Scene a", "Scene b");

    press(/^Сьогодні/);
    press(/^Вчора/);
    await shows();
    FakeIntersectionObserver.setInView(true);
    await shows("Scene c");

    await new Promise((done) => setTimeout(done, 50));
    expect(server.count(NEXT)).toBe(1);
    expect(titles()).toEqual(["Scene c"]);
  });

  it("offers to try a failed page again instead of repeating it", async () => {
    FakeIntersectionObserver.setInView(true);
    const server = await open({ [LIST]: [first], [NEXT]: [() => apiError(500, "Ні."), last] });

    const retry = await list().findByRole("button", { name: "Спробувати ще раз" });
    await new Promise((done) => setTimeout(done, 50));
    expect(server.count(NEXT)).toBe(1);

    fireEvent.click(retry);
    await shows("Scene a", "Scene b", "Scene c");
  });
});

describe("rows", () => {
  it("says how a scene is doing", async () => {
    const processing = { ...a, breakdownStatus: "processing" as const };
    const failed = { ...b, breakdownStatus: "failed" as const };
    await open({ [LIST]: [() => json(sceneList([processing, failed, c]))] });
    await shows("Scene a", "Scene b", "Scene c");

    expect(list().getByLabelText("Сцена розбивається на шоти")).toBeTruthy();
    expect(list().getByLabelText("Сцену не вдалося розбити на шоти")).toBeTruthy();
    expect(list().getByLabelText("1 з 3 шотів затверджено")).toBeTruthy();
  });

  it("follows the events of the server", async () => {
    await open();
    await shows("Scene a", "Scene b", "Scene c");

    const data = { sceneId: "a", shot: shotView(), progress: { approved: 3, total: 3 } };
    act(() => FakeEventSource.last.send({ type: "shot.updated", data }));
    expect(await list().findByLabelText("Усі шоти затверджено: 3")).toBeTruthy();

    updated(archived(b), 1);
    await shows("Scene a", "Scene c");
    updated(b);
    await shows("Scene a", "Scene b", "Scene c");
  });
});

it("renames the days at midnight", async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 29, 23, 59, 50), shouldAdvanceTime: true });
  const evening = sceneItem("a", { createdAt: new Date(2026, 11, 29, 20, 0).toISOString() });
  await open({ [LIST]: [() => json(sceneList([evening]))] });
  expect(await screen.findByRole("button", { name: /^Сьогодні, 29 грудня/ })).toBeTruthy();

  await act(() => vi.advanceTimersByTimeAsync(11_000));
  expect(screen.getByRole("button", { name: /^Вчора, 29 грудня/ })).toBeTruthy();
});

describe("archive", () => {
  const PATCH = "PATCH /api/scenes/b";

  it("archives at once, moves the focus to the next row and can be undone", async () => {
    const answer = deferred<Response>();
    const server = await open({
      [LIST]: [all, () => json(sceneList([a, c], { archivedCount: 1 })), all],
      [PATCH]: [() => answer.promise, () => json(asScene(b))],
    });
    await shows("Scene a", "Scene b", "Scene c");

    await choose("b", "Архівувати");
    await shows("Scene a", "Scene c");
    expect(document.activeElement?.getAttribute("title")).toMatch(/^Scene c\n/);
    expect(screen.getByRole("button", { name: /^Архів\s*1$/ })).toBeTruthy();

    press("Повернути");
    answer.resolve(json(asScene(archived(b))));
    await shows("Scene a", "Scene b", "Scene c");
    expect(server.bodies(PATCH)).toEqual([{ archived: true }, { archived: false }]);
  });

  it("lets each of two archived scenes be restored by its own button", async () => {
    const OTHER = "PATCH /api/scenes/a";
    const gone = new Set<SceneListItem>();
    const move = (scene: SceneListItem) => [
      () => {
        gone.add(scene);
        return json(asScene(archived(scene)));
      },
      () => {
        gone.delete(scene);
        return json(asScene(scene));
      },
    ];
    const server = await open({
      [LIST]: [() => json(sceneList([a, b, c].filter((scene) => !gone.has(scene))))],
      [PATCH]: move(b),
      [OTHER]: move(a),
    });
    await shows("Scene a", "Scene b", "Scene c");
    await choose("a", "Архівувати");
    await shows("Scene b", "Scene c");
    await choose("b", "Архівувати");
    // The menu closes first.
    await shows("Scene c");

    const undo = (title: string) => {
      const toasts = [...document.querySelectorAll<HTMLElement>("[data-kind]")];
      const toast = toasts.find(({ textContent }) =>
        textContent?.includes(`Сцену "${title}" перенесено в архів`),
      );
      if (!toast) throw new Error(`No toast about ${title}`);
      fireEvent.click(within(toast).getByRole("button", { name: "Повернути" }));
    };
    undo("Scene a");
    const both = [{ archived: true }, { archived: false }];
    await waitFor(() => expect(server.bodies(OTHER)).toEqual(both));
    expect(server.bodies(PATCH)).toEqual([{ archived: true }]);
    undo("Scene b");
    await waitFor(() => expect(server.bodies(PATCH)).toEqual(both));
    await shows("Scene a", "Scene b", "Scene c");
  });

  it("puts the scene back when the server refuses", async () => {
    await open({ [PATCH]: [() => apiError(500, "Помилка сервера.")] });
    await shows("Scene a", "Scene b", "Scene c");

    await choose("b", "Архівувати");
    expect(await screen.findByText("Помилка сервера.")).toBeTruthy();
    await shows("Scene a", "Scene b", "Scene c");
  });

  it("shows the archive in the same place and restores from it", async () => {
    await open({
      [ARCHIVE]: [() => json(sceneList([archived(b)], { archivedCount: 1 })), () => json(sceneList([]))],
      [PATCH]: [() => json(asScene(b))],
    });
    await shows("Scene a", "Scene b", "Scene c");

    press(/^Архів/);
    await shows("Scene b");
    await choose("b", "Повернути з архіву");
    await shows();
    expect(await screen.findByRole("img", { name: "В архіві порожньо" })).toBeTruthy();
  });
});

describe("delete", () => {
  const DELETE = "DELETE /api/scenes/a";
  const gone = () => new Response(null, { status: 204 });

  it("asks first, with the focus on the way out", async () => {
    const server = await open();
    await shows("Scene a", "Scene b", "Scene c");
    await choose("a", "Видалити");

    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("Видалити сцену «Scene a»?")).toBeTruthy();
    const cancel = dialog.getByRole("button", { name: "Скасувати" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));

    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(server.count(DELETE)).toBe(0);
    expect(titles()).toHaveLength(3);
  });

  it.each([
    ["", gone],
    [" that another tab has deleted before", () => apiError(404, "Сцену не знайдено")],
  ])("deletes the open scene%s and opens a new one", async (_, answer) => {
    const without = () => json(sceneList([b, c]));
    await open(
      { [LIST]: [all, without], "GET /api/scenes/a": [ready("a")], [DELETE]: [answer] },
      "/scenes/a",
    );
    expect(await screen.findByRole("article")).toBeTruthy();
    await shows("Scene a", "Scene b", "Scene c");

    await choose("a", "Видалити");
    const dialog = within(await screen.findByRole("alertdialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Видалити" }));

    expect(await screen.findByRole("heading", { name: "Нова сцена" })).toBeTruthy();
    await shows("Scene b", "Scene c");
  });

  it("waits for a slow server, and says when the deletion failed", async () => {
    const answer = deferred<Response>();
    const server = await open({ [DELETE]: [() => answer.promise] });
    await shows("Scene a", "Scene b", "Scene c");
    await choose("a", "Видалити");

    const dialog = within(await screen.findByRole("alertdialog"));
    const confirm = dialog.getByRole("button", { name: "Видалити" });
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm.getAttribute("aria-disabled")).toBe("true"));
    fireEvent.click(confirm);
    fireEvent.keyDown(confirm, { key: "Escape" });
    fireEvent.click(dialog.getByRole("button", { name: "Скасувати" }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();

    answer.resolve(apiError(500, "База зайнята."));
    expect(await dialog.findByText("База зайнята.")).toBeTruthy();
    expect(server.count(DELETE)).toBe(1);

    fireEvent.click(dialog.getByRole("button", { name: "Скасувати" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(titles()).toHaveLength(3);
  });

  it("closes the scene when another tab deletes it", async () => {
    const server = await open({ "GET /api/scenes/a": [ready("a")] }, "/scenes/a");
    expect(await screen.findByRole("article")).toBeTruthy();

    deleted("a");
    expect(await screen.findByRole("heading", { name: "Нова сцена" })).toBeTruthy();
    await shows("Scene b", "Scene c");
    expect(server.count("GET /api/scenes/a")).toBe(1);
  });
});
