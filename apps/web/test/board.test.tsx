// @vitest-environment jsdom
import { isIncludedInRunAll, type ShotView } from "@storyboard/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { createQueryClient } from "../src/store/queries.ts";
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
  stubPictures,
  take,
} from "./fakes.ts";

const EDIT = "PATCH /api/shots/shot-1";
const APPROVE = "PUT /api/shots/shot-1/approval";
const UNAPPROVE = "DELETE /api/shots/shot-1/approval";
const GENERATE = "POST /api/shots/shot-1/takes";
const LONG_LINE = "one two three four five six seven eight nine ten";

type Routes = Parameters<typeof fakeServer>[0];

async function openBoard(shot: ShotView, routes: Routes = {}) {
  const server = fakeServer({
    ...baseRoutes,
    "GET /api/scenes/scene-1": [() => json(sceneDetail("ready", { shots: [shot] }))],
    ...routes,
  });

  window.history.replaceState(null, "", "/scenes/scene-1");
  render(<App client={createQueryClient()} />);
  await screen.findByRole("article");
  await waitFor(() => expect(button("Редагувати шот 1").disabled).toBe(false));

  return server;
}

const card = () => screen.getByRole("article");
const status = () => card().dataset.status;
const button = (name: string) => within(card()).getByRole<HTMLButtonElement>("button", { name });
const findButton = (name: string) => within(card()).queryByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name));
/** The picture on the card; the button in its corner has the same name. */
const largePictureButton = () =>
  screen.getAllByRole("button", { name: "Відкрити кадр шота 1 на весь екран" })[0] as HTMLElement;

it("shows unchecked lines as a note, apart from the errors, and blocks nothing", async () => {
  const detail = sceneDetail("ready", { shots: [shotView()] });
  const breakdownIssues = [
    { code: "text_missing" as const, message: "Загублено слова." },
    { code: "text_not_checked" as const, message: "Перевірте самостійно." },
  ];
  const scene = { ...detail.scene, breakdownIssues };
  await openBoard(shotView(), {
    "GET /api/scenes/scene-1": [() => json({ ...detail, scene })],
  });

  const errors = screen.getByRole("region", { name: "Зауваження до сцени" });
  const note = screen.getByRole("region", { name: "Не вдалося звірити репліки з текстом сцени" });
  expect(errors.textContent).toBe("Загублено слова.");
  expect(note.textContent).toBe("Перевірте самостійно.");
  expect(note.className).not.toContain("destructive");
  expect(button("Згенерувати").disabled).toBe(false);
  expect(screen.getByRole("button", { name: /^Згенерувати всі/ })).toBeTruthy();
});

/** What the server tells every tab after a change. */
function sendShot(shot: ShotView) {
  const data = { sceneId: "scene-1", shot, progress: { approved: 0, total: 1 } };
  act(() => FakeEventSource.last.send({ type: "shot.updated", data }));
}

beforeEach(() => {
  stubBrowser();
  stubPictures("cached");
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("shot card", () => {
  const done = take("a", "done");

  it.each<[string, Partial<ShotView>, string, string[], string[]]>([
    ["idle", {}, "Чекає", ["Згенерувати"], ["Затвердити"]],
    ["queued", { takes: [take("a", "queued")] }, "У черзі", [], ["Згенерувати", "Затвердити"]],
    ["generating", { takes: [take("a", "generating")] }, "Генерується", [], ["Згенерувати"]],
    ["ready", { takes: [done] }, "Оберіть дубль", ["Затвердити", "Згенерувати ще раз"], []],
    [
      "approved",
      { takes: [done], approvedTakeId: "a" },
      "Затверджено",
      ["Зняти затвердження", "Згенерувати ще раз"],
      ["Затвердити"],
    ],
    ["error", { takes: [take("a", "error")] }, "Помилка", ["Згенерувати ще раз"], ["Затвердити"]],
    [
      "fix",
      { takes: [done], issues: [{ code: "line_too_long", message: "Задовга." }] },
      "Задовга репліка",
      ["Виправити шот"],
      ["Згенерувати", "Згенерувати ще раз", "Затвердити"],
    ],
  ])("%s", async (state, shot, label, present, absent) => {
    await openBoard(shotView(shot));

    expect(status()).toBe(state);
    const badge = within(card()).getByRole("heading").parentElement as HTMLElement;
    expect(within(badge).getByText(label)).toBeTruthy();
    for (const name of present) expect(findButton(name), name).toBeTruthy();
    for (const name of absent) expect(findButton(name), name).toBeNull();
  });

  it("counts a generation from its start, not from its creation", async () => {
    const startedAt = new Date(Date.now() - 65_000).toISOString();
    await openBoard(shotView({ takes: [take("a", "generating", { startedAt })] }));
    expect(within(card()).getByText(/^1:0[5-7]$/)).toBeTruthy();
  });

  it("shows the prompts of failed and running takes too", async () => {
    await openBoard(shotView({ takes: [take("a", "error"), take("b", "generating")] }));
    press("Порівняти дублі шота 1");

    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/^Prompt of b/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Дубль 1, помилка" }));
    expect(dialog.getByText(/^Prompt of a/)).toBeTruthy();
    expect(dialog.getByText("Генератор не зміг створити зображення.")).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "Затвердити" })).toBeNull();
  });

  it("shows why a generation failed", async () => {
    await openBoard(shotView({ takes: [take("a", "error")] }));
    expect(within(card()).getByText("Генератор не зміг створити зображення.")).toBeTruthy();
  });

  it("does not offer to approve a stale take", async () => {
    await openBoard(shotView({ version: 2, takes: [done, take("b", "done")] }));

    expect(within(card()).getByRole("button", { name: "Дубль 1, застарілий" })).toBeTruthy();
    expect(findButton("Затвердити")).toBeNull();

    press("Порівняти дублі шота 1");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Затвердити" })).toBeNull();
  });

  it("follows events", async () => {
    await openBoard(shotView({ takes: [take("a", "generating")] }));

    sendShot(shotView({ takes: [done] }));

    await waitFor(() => expect(status()).toBe("ready"));
  });
});

describe("picture of a take", () => {
  const LOADING = "Затвердити: кадр ще завантажується";
  const FAILED = "Затвердити: кадр не завантажився";
  const spinner = () => within(card()).queryByRole("status", { name: "Кадр завантажується" });
  const pick = (n: number) => press(`Дубль ${n}`);

  /** Seen pictures are remembered by address, so every test has its own. */
  let first = "";
  let second = "";
  let tests = 0;

  beforeEach(() => {
    tests += 1;
    first = `take-${tests}-a`;
    second = `take-${tests}-b`;
    stubPictures("manual");
  });

  /** Finishes the picture of a take in every place that shows it. */
  function finish(id: string, event: "load" | "error" = "load") {
    const images = document.querySelectorAll(`img[src*="/${id}/"]`);
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) fireEvent[event](image);
  }

  const openTwo = () =>
    openBoard(shotView({ takes: [take(first, "done"), take(second, "done")] }));

  it("cannot be approved before it is seen", async () => {
    await openBoard(shotView({ takes: [take(first, "done")] }));
    expect(button(LOADING).disabled).toBe(true);
    expect(spinner()).toBeTruthy();

    finish(first);
    expect(button("Затвердити").disabled).toBe(false);
    expect(spinner()).toBeNull();
  });

  it("is not enabled by a late picture of another take", async () => {
    await openTwo();
    finish(first);
    expect(button(LOADING).disabled).toBe(true);
    expect(card().querySelector(`.shot-picture img[src*="/${first}/"]`)).toBeNull();

    pick(1);
    finish(first);
    expect(button("Затвердити").disabled).toBe(false);
    pick(2);
    expect(button(LOADING).disabled).toBe(true);

    finish(second);
    expect(button("Затвердити").disabled).toBe(false);
  });

  it("stays blocked after a failure until it is loaded again", async () => {
    await openBoard(shotView({ takes: [take(first, "done")] }));
    finish(first, "error");
    expect(button(FAILED).disabled).toBe(true);
    expect(within(card()).getByText("Зображення не завантажилось")).toBeTruthy();

    press("Завантажити ще раз");
    expect(button(LOADING).disabled).toBe(true);
    finish(first);
    expect(button("Затвердити").disabled).toBe(false);
  });

  it("recovers everywhere at once and keeps the focus in its frame", async () => {
    await openBoard(shotView({ takes: [take(first, "done")], approvedTakeId: first }));
    const pictures = () => [
      ...document.querySelectorAll(`.shot-picture img, button[aria-pressed] img, section img`),
    ];
    finish(first);
    expect(pictures()).toHaveLength(3);

    // One place fails: the picture is the same everywhere.
    const [image] = pictures();
    if (image) fireEvent.error(image);
    expect(pictures()).toHaveLength(0);

    button("Завантажити ще раз").focus();
    press("Завантажити ще раз");
    expect(document.activeElement).toBe(largePictureButton());
    finish(first);
    expect(pictures()).toHaveLength(3);
    expect(document.activeElement).toBe(largePictureButton());
  });

  it("is shown without a spinner when it is cached", async () => {
    stubPictures("cached");
    await openBoard(shotView({ takes: [take(first, "done")] }));
    expect(button("Затвердити").disabled).toBe(false);
    expect(spinner()).toBeNull();
  });

  it("is checked for each take in the dialog", async () => {
    await openTwo();
    press("Порівняти дублі шота 1");

    const dialog = await screen.findByRole("dialog");
    finish(first);
    finish(second, "error");
    const inDialog = (name: string) =>
      within(dialog).getByRole<HTMLButtonElement>("button", { name });
    expect(inDialog("Затвердити").disabled).toBe(false);
    expect(inDialog(FAILED).disabled).toBe(true);

    fireEvent.click(inDialog("Завантажити ще раз"));
    finish(second);
    expect(within(dialog).getAllByRole("button", { name: "Затвердити" })).toHaveLength(2);
  });
});

describe("actions", () => {
  const ready = shotView({ takes: [take("a", "done")] });
  const refusal = () => apiError(409, "Дубль уже застарів.");

  it("shows an approval at once and takes it back when the server refuses", async () => {
    const answer = deferred<Response>();
    await openBoard(ready, { [APPROVE]: [() => answer.promise] });

    press("Затвердити");
    await waitFor(() => expect(status()).toBe("approved"));

    answer.resolve(refusal());
    expect(await within(card()).findByText("Дубль уже застарів.")).toBeTruthy();
    expect(status()).toBe("ready");
  });

  it("leaves nothing to press by accident where an approval was given", async () => {
    const server = await openBoard(ready, {
      [APPROVE]: [() => json({ ...ready, approvedTakeId: "a" })],
      [UNAPPROVE]: [() => json(ready)],
    });
    const again = button("Згенерувати ще раз");

    button("Затвердити").focus();
    press("Затвердити");
    await waitFor(() => expect(status()).toBe("approved"));
    expect(document.activeElement).toBe(button("Дубль 1, затверджений"));
    expect(button("Згенерувати ще раз")).toBe(again);
    expect(button("Зняти затвердження").closest("header")).toBeTruthy();
    expect(within(card()).getAllByText("Затверджено")).toHaveLength(1);

    // The second Enter lands on the shown take, which changes nothing.
    fireEvent.click(document.activeElement as HTMLElement);
    expect(status()).toBe("approved");
    expect(server.count(UNAPPROVE) + server.count(GENERATE)).toBe(0);

    // Pressed on purpose, it works at once.
    button("Зняти затвердження").focus();
    press("Зняти затвердження");
    await waitFor(() => expect(status()).toBe("ready"));
    expect(document.activeElement).toBe(button("Дубль 1"));
    expect(server.count(UNAPPROVE)).toBe(1);
  });

  it("brings an approval back when removing it fails", async () => {
    const answer = deferred<Response>();
    await openBoard({ ...ready, approvedTakeId: "a" }, { [UNAPPROVE]: [() => answer.promise] });

    press("Зняти затвердження");
    await waitFor(() => expect(status()).toBe("ready"));

    answer.resolve(apiError(500, "Помилка сервера."));
    await waitFor(() => expect(status()).toBe("approved"));
  });

  it("puts a shot in the queue at once and takes it out when the server refuses", async () => {
    const answer = deferred<Response>();
    await openBoard(shotView(), { [GENERATE]: [() => answer.promise] });

    press("Згенерувати");
    await waitFor(() => expect(status()).toBe("queued"));

    answer.resolve(refusal());
    await waitFor(() => expect(status()).toBe("idle"));
  });

  it("starts one generation when it is clicked twice at once", async () => {
    const answer = deferred<Response>();
    const server = await openBoard(shotView(), { [GENERATE]: [() => answer.promise, refusal] });

    const generate = button("Згенерувати");
    act(() => {
      generate.click();
      generate.click();
    });
    await waitFor(() => expect(status()).toBe("queued"));
    answer.resolve(json(shotView({ takes: [take("a", "queued")] })));

    await waitFor(() => expect(within(card()).queryByRole("alert")).toBeNull());
    await new Promise((done) => setTimeout(done, 20));
    expect(server.count(GENERATE)).toBe(1);
    expect(within(card()).queryByText("Дубль уже застарів.")).toBeNull();
  });

  it("drops the error of an old action when a newer take starts", async () => {
    await openBoard(ready, { [APPROVE]: [refusal] });
    press("Затвердити");
    expect(await within(card()).findByText("Дубль уже застарів.")).toBeTruthy();

    sendShot({ ...ready, takes: [take("a", "done"), take("b", "generating")] });
    await waitFor(() => expect(status()).toBe("generating"));
    expect(within(card()).queryByText("Дубль уже застарів.")).toBeNull();
  });

  it("keeps the approval that the server confirmed", async () => {
    const server = await openBoard(ready, {
      [APPROVE]: [() => json({ ...ready, approvedTakeId: "a" })],
    });

    press("Затвердити");
    await waitFor(() => expect(server.bodies(APPROVE)).toEqual([{ takeId: "a" }]));
    expect(await screen.findAllByText("1/1")).not.toHaveLength(0);
    expect(status()).toBe("approved");
  });
});

describe("the shown take around an approval", () => {
  const a = take("a", "done");
  const b = take("b", "done");
  const c = take("c", "done");
  const shown = () =>
    within(card()).getAllByRole("button", { name: /^Дубль/, pressed: true })
      .map((thumb) => thumb.getAttribute("aria-label")?.replace(/,.*/, ""));
  const three = (overrides: Partial<ShotView> = {}) => shotView({ takes: [a, b, c], ...overrides });

  /** Take 1 is looked at, then take 3 arrives and is shown. */
  async function openWithOldPick(routes: Routes = {}) {
    await openBoard(shotView({ takes: [a, b] }), routes);
    press("Дубль 1");
    expect(shown()).toEqual(["Дубль 1"]);
    sendShot(three());
    await waitFor(() => expect(shown()).toEqual(["Дубль 3"]));
  }

  it("stays on the approved take, not on one picked before a newer one", async () => {
    await openWithOldPick({ [APPROVE]: [() => json(three({ approvedTakeId: "c" }))] });
    press("Затвердити");
    await waitFor(() => expect(status()).toBe("approved"));
    expect(shown()).toEqual(["Дубль 3"]);
    expect(findButton("Затвердити")).toBeNull();

    sendShot(three());
    await waitFor(() => expect(shown()).toEqual(["Дубль 3"]));
  });

  it("follows an approval from another tab, and stays there when it is removed", async () => {
    await openBoard(three());
    press("Дубль 1");
    sendShot(three({ approvedTakeId: "b" }));
    await waitFor(() => expect(status()).toBe("approved"));
    expect(shown()).toEqual(["Дубль 2"]);
    sendShot(three());
    await waitFor(() => expect(status()).toBe("ready"));
    expect(shown()).toEqual(["Дубль 2"]);
  });

  it("stays on an older take whose approval was there from the start", async () => {
    await openBoard(three({ approvedTakeId: "a" }));
    expect(shown()).toEqual(["Дубль 1"]);
    sendShot(three());
    await waitFor(() => expect(status()).toBe("ready"));
    expect(shown()).toEqual(["Дубль 1"]);
  });

  it("lets another take of an approved shot be looked at and approved instead", async () => {
    await openBoard(shotView({ takes: [a, b], approvedTakeId: "b" }), {
      [APPROVE]: [() => json(three({ approvedTakeId: "a" }))],
    });
    press("Дубль 1");
    // A take that arrives now does not change the picture under the pointer.
    sendShot(three({ approvedTakeId: "b" }));
    await waitFor(() => expect(findButton("Дубль 3")).toBeTruthy());
    expect(shown()).toEqual(["Дубль 1"]);
    expect(button("Дубль 2, затверджений")).toBeTruthy();
    expect(button("Затвердити").closest(".shot-actions")).toBeTruthy();
    expect(within(card()).getAllByText("Затверджено")).toHaveLength(1);

    press("Затвердити");
    await waitFor(() => expect(button("Дубль 1, затверджений")).toBeTruthy());
    expect(shown()).toEqual(["Дубль 1"]);
  });

  it("goes to a good take when removing the approval outdates the approved one", async () => {
    await openBoard(shotView({ takes: [a, b], approvedTakeId: "a" }), {
      [UNAPPROVE]: [
        () => json(shotView({ version: 2, takes: [a, { ...b, shotVersion: 2 }] })),
      ],
    });
    press("Зняти затвердження");
    await waitFor(() => expect(shown()).toEqual(["Дубль 2"]));
    expect(findButton("Затвердити")).toBeTruthy();
    // It can still be looked at.
    press("Дубль 1, застарілий");
    expect(shown()).toEqual(["Дубль 1"]);
  });
});

describe("the row of takes on the card", () => {
  const takes = (count: number) =>
    Array.from({ length: count }, (_, i) => take(`t${i + 1}`, "done"));
  const row = () =>
    within(card()).getAllByRole("button", { name: /^(Дубль|Усі дублі)/ }).map((tile) => tile.title);

  it("has all of a few takes", async () => {
    await openBoard(shotView({ takes: takes(3) }));
    expect(row()).toEqual(["Дубль 1", "Дубль 2", "Дубль 3"]);
  });

  it("keeps one line with the approved and the newest takes, and opens all in the comparison", async () => {
    await openBoard(shotView({ takes: takes(12), approvedTakeId: "t2" }));
    expect(row()).toEqual([
      "Дубль 2, затверджений",
      "Дубль 10",
      "Дубль 11",
      "Дубль 12",
      "Усі дублі, ще 8",
    ]);
    // The picked tile stays under the pointer.
    press("Дубль 11");
    expect(row()[2]).toBe("Дубль 11");

    press("Усі дублі, ще 8");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("heading", { name: "Шот 1: дублі" })).toBeTruthy();
    expect(dialog.getAllByRole("button", { name: /^Дубль/ })).toHaveLength(12);
  });

  it("hides the oldest one when a take arrives in a full row", async () => {
    await openBoard(shotView({ takes: takes(5) }));
    expect(row()).toHaveLength(5);
    sendShot(shotView({ takes: takes(6) }));
    await waitFor(() =>
      expect(row()).toEqual(["Дубль 3", "Дубль 4", "Дубль 5", "Дубль 6", "Усі дублі, ще 2"]),
    );
  });
});

it('counts for "generate all" exactly the shots that the server would start', async () => {
  const old = [take("a", "done")];
  const shots = [
    shotView(),
    shotView({ takes: [take("a", "error")] }),
    shotView({ version: 2, takes: old, approvedTakeId: "a" }),
    shotView({ takes: old }),
    shotView({ takes: [take("a", "queued")] }),
    shotView({ issues: [{ code: "text_changed", message: "Репліку змінено." }] }),
    shotView({ takes: [...old, take("b", "error")] }),
    shotView({ takes: [...old, take("b", "error")], approvedTakeId: "a" }),
  ].map((shot, i) => ({ ...shot, id: `shot-${i + 1}`, n: i + 1 }));
  expect(shots.map(isIncludedInRunAll)).toEqual([
    true,
    true,
    true,
    false,
    false,
    false,
    true,
    false,
  ]);

  fakeServer({
    ...baseRoutes,
    "GET /api/scenes/scene-1": [() => json(sceneDetail("ready", { shots }))],
    "POST /api/scenes/scene-1/takes": [() => new Promise<Response>(() => {})],
  });
  window.history.replaceState(null, "", "/scenes/scene-1");
  render(<App client={createQueryClient()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Згенерувати всі, шотів: 4" }));

  // Shown as waiting before the server answers: the same shots, and no others.
  await waitFor(() =>
    expect(screen.getAllByRole("article").map((card) => card.dataset.status)).toEqual([
      "queued",
      "queued",
      "queued",
      "ready",
      "queued",
      "fix",
      "queued",
      "approved",
    ]),
  );
});

describe("the button that starts all shots", () => {
  const failed = (id: string, overrides: Partial<ShotView> = {}) =>
    shotView({ id, takes: [take(`${id}-a`, "error")], ...overrides });
  const show = async (...shots: ShotView[]) => {
    const START = "POST /api/scenes/scene-1/takes";
    const server = fakeServer({
      ...baseRoutes,
      "GET /api/scenes/scene-1": [() => json(sceneDetail("ready", { shots }))],
      [START]: [() => new Promise<Response>(() => {})],
    });
    window.history.replaceState(null, "", "/scenes/scene-1");
    render(<App client={createQueryClient()} />);
    await screen.findAllByRole("article");
    return () => server.count(START);
  };
  const names = () =>
    screen
      .queryAllByRole("button", { name: /, шотів: \d+$/ })
      .map((button) => button.getAttribute("aria-label"))
      .filter((name) => !name?.startsWith("Затвердити"));

  it("offers to retry when only failed shots are left", async () => {
    const done = shotView({ id: "done", takes: [take("x", "done")] });
    const started = await show(failed("s1"), failed("s2"), done);
    expect(names()).toEqual(["Повторити невдалі, шотів: 2"]);

    fireEvent.click(screen.getByRole("button", { name: "Повторити невдалі, шотів: 2" }));
    await waitFor(() => expect(started()).toBe(1));
    expect(names()).toEqual([]);
  });

  it.each([
    ["never generated", shotView({ id: "s2" })],
    ["outdated since it failed", failed("s2", { version: 2 })],
  ])("takes the failed ones along with a shot that was %s", async (_, other) => {
    await show(failed("s1"), other);
    expect(names()).toEqual(["Згенерувати всі, шотів: 2"]);
  });

  it("retries a failed shot that has an older good take, and leaves its approval to the card", async () => {
    stubPictures("cached");
    const tried = [take("good", "done"), take("bad", "error")];
    const started = await show(
      failed("s1", { takes: tried }),
      shotView({ id: "s2", takes: tried, approvedTakeId: "good" }),
    );
    expect(names()).toEqual(["Повторити невдалі, шотів: 1"]);

    fireEvent.click(screen.getByRole("button", { name: "Повторити невдалі, шотів: 1" }));
    await waitFor(() => expect(started()).toBe(1));
    expect(names()).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Затвердити всі/ })).toBeNull();
    const card = within(screen.getAllByRole("article")[0] as HTMLElement);
    expect(card.getByRole("button", { name: "Затвердити" })).toBeTruthy();
  });

  it("tells about a failure in a toast, not in the header, and can be pressed again", async () => {
    fakeServer({
      ...baseRoutes,
      "GET /api/scenes/scene-1": [() => json(sceneDetail("ready", { shots: [shotView()] }))],
      "POST /api/scenes/scene-1/takes": [() => apiError(500, "Помилка сервера.")],
    });
    window.history.replaceState(null, "", "/scenes/scene-1");
    render(<App client={createQueryClient()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Згенерувати всі, шотів: 1" }));

    const [error, ...others] = await screen.findAllByText("Помилка сервера.");
    expect(others).toEqual([]);
    expect(error?.closest<HTMLElement>("[data-kind]")?.dataset.kind).toBe("error");
    await waitFor(() => expect(names()).toEqual(["Згенерувати всі, шотів: 1"]));
    fireEvent.click(screen.getByRole("button", { name: "Закрити сповіщення" }));
  });

  it("is hidden when there is nothing to start", async () => {
    await show(shotView({ takes: [take("x", "done")] }));
    expect(names()).toEqual([]);
  });
});

describe("large picture", () => {
  const twoTakes = { takes: [take("a", "done"), take("b", "done")] };
  const dialog = () => within(screen.getByRole("dialog"));
  const picture = () => dialog().getByRole("button", { name: "Наблизити кадр" });
  const isZoomed = () => picture().getAttribute("aria-pressed") === "true";
  const open = () => fireEvent.click(largePictureButton());
  const scale = () => Number(/scale\((.+)\)/.exec(stage().style.transform)?.[1] ?? 1);
  const stage = () => picture().closest<HTMLElement>("[style]") as HTMLElement;

  beforeEach(() => stubPictures("cached"));

  it("opens from the picture itself only while there is nothing to compare", async () => {
    await openBoard(shotView({ takes: [take("x", "error"), take("a", "done")] }));
    open();
    expect(picture()).toBeTruthy();
    fireEvent.click(dialog().getByRole("button", { name: "Закрити" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    sendShot(shotView(twoTakes));
    fireEvent.click(await screen.findByRole("button", { name: "Порівняти дублі шота 1" }));
    expect(dialog().getAllByRole("button", { name: "Затвердити" })).toHaveLength(2);
  });

  it("zooms with the wheel between the whole picture and the largest one", async () => {
    // The picture is 360×640, and so is the stage.
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(640);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(360);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(640);
    await openBoard(shotView({ takes: [take("a", "done")] }));
    open();
    const wheel = (deltaY: number) => fireEvent.wheel(picture(), { deltaY });

    // False: the page behind neither scrolls nor zooms.
    expect(wheel(-100)).toBe(false);
    expect(scale()).toBeCloseTo(1.22, 2);
    wheel(-100);
    expect(scale()).toBeCloseTo(1.49, 2);
    wheel(-5000);
    expect(scale()).toBe(2.5);
    wheel(5000);
    expect(isZoomed()).toBe(false);

    wheel(-100);
    fireEvent.click(picture(), { detail: 1 });
    expect(isZoomed()).toBe(false);
  });

  it("does not undo the zoom with the second click of a double click", async () => {
    await openBoard(shotView({ takes: [take("a", "done")] }));
    open();
    fireEvent.click(picture(), { detail: 1 });
    fireEvent.click(picture(), { detail: 2 });
    expect(isZoomed()).toBe(true);
    fireEvent.click(picture(), { detail: 1 });
    expect(isZoomed()).toBe(false);
  });

  it("switches takes, and approves the one that is shown", async () => {
    const server = await openBoard(shotView(twoTakes), {
      [APPROVE]: [() => json(shotView({ ...twoTakes, approvedTakeId: "a" }))],
    });
    open();
    expect(dialog().getByText(/^Prompt of b/)).toBeTruthy();

    fireEvent.keyDown(picture(), { key: "ArrowLeft" });
    expect(dialog().getByText(/^Prompt of a/)).toBeTruthy();
    fireEvent.click(dialog().getByRole("button", { name: "Затвердити" }));
    await waitFor(() => expect(server.bodies(APPROVE)).toEqual([{ takeId: "a" }]));
    expect(await dialog().findByText("Затверджено")).toBeTruthy();
    expect(dialog().queryByRole("button", { name: "Затвердити" })).toBeNull();
  });

  it("stays on its take when a new one arrives", async () => {
    await openBoard(shotView({ takes: [take("a", "done")] }));
    open();
    sendShot(shotView(twoTakes));
    expect(await dialog().findByRole("button", { name: "Дубль 2" })).toBeTruthy();
    expect(dialog().getByText(/^Prompt of a/)).toBeTruthy();
  });

  it("does not offer to approve a stale take", async () => {
    await openBoard(shotView({ version: 2, takes: [take("a", "done")] }));
    open();
    expect(dialog().getByText("Застарілий")).toBeTruthy();
    expect(dialog().queryByRole("button", { name: "Затвердити" })).toBeNull();
  });

  it("zooms with a click and back, not at the end of a drag, and starts anew on another take", async () => {
    Element.prototype.setPointerCapture = () => {};
    await openBoard(shotView(twoTakes));
    open();
    fireEvent.click(picture());
    expect(isZoomed()).toBe(true);

    fireEvent.pointerDown(picture(), { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(picture(), { clientX: 40, clientY: 10, buttons: 1 });
    fireEvent.pointerUp(picture());
    fireEvent.click(picture());
    expect(isZoomed()).toBe(true);

    // The arrows move the zoomed picture and do not change the take.
    fireEvent.keyDown(picture(), { key: "ArrowLeft" });
    expect(dialog().getByText(/^Prompt of b/)).toBeTruthy();

    fireEvent.click(picture());
    expect(isZoomed()).toBe(false);
    fireEvent.click(picture());
    fireEvent.click(dialog().getByRole("button", { name: "Дубль 1" }));
    expect(isZoomed()).toBe(false);
  });
});

describe("a dialog opened again", () => {
  const three = shotView({ takes: [take("a", "done"), take("b", "done"), take("c", "done")] });
  const inDialog = () => within(screen.getByRole("dialog"));
  const pressed = () => inDialog().getByRole("button", { name: /^Дубль/, pressed: true }).title;
  const close = async () => {
    fireEvent.click(inDialog().getByRole("button", { name: "Закрити" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };

  it("shows and approves the second take of a shot that had none", async () => {
    stubPictures("cached");
    const server = await openBoard(shotView(), {
      [APPROVE]: [() => new Promise<Response>(() => {})],
    });
    for (const takes of [[take("t1", "done")], [take("t1", "done"), take("t2", "done")]]) {
      sendShot(shotView({ takes }));
      const name = `Дубль ${takes.length}`;
      await waitFor(() => expect(button(name).getAttribute("aria-pressed")).toBe("true"));
    }

    fireEvent.click(largePictureButton());
    expect(pressed()).toBe("Дубль 2");
    fireEvent.click(inDialog().getByRole("button", { name: "Затвердити" }));
    await waitFor(() => expect(server.bodies(APPROVE)).toEqual([{ takeId: "t2" }]));
  });

  it("has the take of the card in full screen", async () => {
    stubPictures("cached");
    await openBoard(three);
    fireEvent.click(largePictureButton());
    fireEvent.click(inDialog().getByRole("button", { name: "Дубль 1" }));
    await close();
    press("Дубль 2");
    fireEvent.click(largePictureButton());
    expect(pressed()).toBe("Дубль 2");
  });

  it("has the take of the card in the comparison", async () => {
    await openBoard(three);
    press("Порівняти дублі шота 1");
    fireEvent.click(inDialog().getByRole("button", { name: "Дубль 1" }));
    await close();
    press("Дубль 2");
    press("Порівняти дублі шота 1");
    expect(inDialog().getByText("Промпт: дубль 2")).toBeTruthy();
  });
});

describe("edit dialog", () => {
  // The page behind an open dialog is hidden, so only the dialog is searched.
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  const press = (name: string) => fireEvent.click(button(name));
  const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
  const type = (name: string, value: string) =>
    fireEvent.change(field(name), { target: { value } });

  it("does not save a line that is too long until the shot is made longer", async () => {
    const server = await openBoard(shotView(), { [EDIT]: [() => json(shotView({ version: 2 }))] });
    press("Редагувати шот 1");

    type("Репліка", LONG_LINE);
    expect(button("Зберегти").disabled).toBe(true);
    fireEvent.submit(screen.getByRole("form"));
    expect(server.count(EDIT)).toBe(0);

    press("Збільшити до 4 с");
    press("Зберегти");
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
    expect(server.bodies(EDIT)).toEqual([
      { duration: 4, line: { speaker: "maya", text: LONG_LINE } },
    ]);
  });

  it("tells beside the buttons what saving takes away, once the draft can be saved", async () => {
    await openBoard(shotView({ takes: [take("a", "done")], approvedTakeId: "a" }));
    press("Редагувати шот 1");
    const note = () => within(screen.getByRole("form")).getByRole("status").textContent;
    expect(note()).toBe("");

    type("Дія", "Maya sits.");
    expect(note()).toBe("Затвердження зніметься. Кадр застаріє: потрібна нова генерація.");
    type("Дія", " ");
    expect(note()).toBe("");
    type("Дія", "Maya sits.");
    type("Тривалість, секунд", "99");
    expect(note()).toBe("");
  });

  it("warns, also on the card, when the approved picture shows an old look", async () => {
    const old = { ...take("a", "done"), prompt: "Maya: 20, red hair; wearing a coat\n" };
    await openBoard(shotView({ takes: [old], approvedTakeId: "a" }));
    const outdates = "Кадр застаріє: потрібна нова генерація.";
    await waitFor(() => expect(button(`Зняти затвердження. ${outdates}`)).toBeTruthy());

    press("Редагувати шот 1");
    type("Тривалість, секунд", "4");
    expect(within(screen.getByRole("form")).getByRole("status").textContent).toBe(
      `Затвердження зніметься. ${outdates}`,
    );
  });

  it("warns only about the approval when a take with the new look remains", async () => {
    const old = { ...take("a", "done"), prompt: "Maya: 20, red hair; wearing a coat\n" };
    await openBoard(shotView({ takes: [old, take("b", "done")], approvedTakeId: "a" }));

    press("Редагувати шот 1");
    type("Тривалість, секунд", "4");
    expect(within(screen.getByRole("form")).getByRole("status").textContent).toBe("Затвердження зніметься.");
    expect(document.querySelector('[title^="Зняти затвердження"]')?.getAttribute("title")).toBe("Зняти затвердження");
  });

  it("opens the large picture above itself, without approval, and gets the focus back", async () => {
    stubPictures("cached");
    const shot = shotView({ takes: [take("a", "done"), take("b", "done")] });
    await openBoard(shot);
    press("Редагувати шот 1");
    type("Дія", "My text");
    const [, corner] = screen.getAllByRole("button", { name: "Відкрити кадр шота 1 на весь екран" });
    corner?.focus();
    fireEvent.click(corner as HTMLElement);

    expect(button("Наблизити кадр")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Затвердити" })).toBeNull();
    press("Дубль 1");
    fireEvent.keyDown(button("Наблизити кадр"), { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("button", { name: "Наблизити кадр" })).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(field("Дія").value).toBe("My text");
    await waitFor(() => expect(document.activeElement).toBe(corner));
  });

  it("moves the focus to an empty field after a try to save, but not while typing", async () => {
    await openBoard(shotView());
    press("Редагувати шот 1");
    type("Дія", "");
    button("Зберегти").focus();
    press("Зберегти");
    expect(document.activeElement).toBe(field("Дія"));

    type("Дія", "Maya sits.");
    type("Репліка", LONG_LINE);
    expect(document.activeElement).toBe(field("Дія"));
  });

  it("asks before the cancel button loses the text", async () => {
    await openBoard(shotView());
    press("Редагувати шот 1");
    press("Скасувати");
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());

    press("Редагувати шот 1");
    type("Дія", "Maya sits.");
    press("Скасувати");
    press("Продовжити редагування");
    await waitFor(() => expect(field("Дія").value).toBe("Maya sits."));
    press("Скасувати");
    press("Не зберігати");
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
  });

  it("does not send an untouched line", async () => {
    const server = await openBoard(shotView(), { [EDIT]: [() => json(shotView({ version: 2 }))] });
    press("Редагувати шот 1");
    type("Дія", "Maya sits.");
    press("Зберегти");

    await waitFor(() => expect(server.bodies(EDIT)).toEqual([{ action: "Maya sits." }]));
    await waitFor(() => expect(document.activeElement).toBe(button("Редагувати шот 1")));
  });

  it("sends a remarked line only when it is accepted", async () => {
    const shot = shotView({ issues: [{ code: "text_changed", message: "Репліку змінено." }] });
    const server = await openBoard(shot, { [EDIT]: [() => json(shotView({ version: 2 }))] });
    press("Виправити шот");
    press("Залишити репліку як є");

    await waitFor(() => expect(server.bodies(EDIT)).toEqual([{ line: shot.line }]));
  });

  it("opens a line that differs from the scene on the line", async () => {
    await openBoard(shotView({ issues: [{ code: "text_changed", message: "Репліку змінено." }] }));
    press("Виправити шот");
    expect(document.activeElement).toBe(field("Репліка"));
  });

  it("keeps the typed text and takes over what another tab changed", async () => {
    const server = await openBoard(shotView(), { [EDIT]: [() => json(shotView({ version: 3 }))] });
    press("Редагувати шот 1");
    type("Дія", "Maya sits.");

    sendShot(shotView({ version: 2, duration: 5 }));
    await waitFor(() => expect(field("Тривалість, секунд").value).toBe("5"));
    expect(field("Дія").value).toBe("Maya sits.");
    expect(screen.queryByText(/в іншому вікні/)).toBeNull();

    press("Зберегти");
    await waitFor(() => expect(server.bodies(EDIT)).toEqual([{ action: "Maya sits." }]));
  });

  it("takes a comma in the duration, and refuses what is not a number", async () => {
    const server = await openBoard(shotView(), { [EDIT]: [() => json(shotView({ version: 2 }))] });
    press("Редагувати шот 1");

    type("Тривалість, секунд", "4 s");
    press("Зберегти");
    expect(field("Тривалість, секунд").getAttribute("aria-invalid")).toBe("true");
    expect(server.count(EDIT)).toBe(0);

    type("Тривалість, секунд", "4,5");
    press("Зберегти");
    await waitFor(() => expect(server.bodies(EDIT)).toEqual([{ duration: 4.5 }]));
  });

  it("shows that the same field was changed in another tab", async () => {
    await openBoard(shotView());
    press("Редагувати шот 1");
    type("Дія", "Maya sits.");

    sendShot(shotView({ version: 2, action: "Maya runs." }));
    expect(await screen.findByText("Дію змінено в іншому вікні: Maya runs.")).toBeTruthy();
    expect(field("Дія").value).toBe("Maya sits.");
  });

  it("keeps the text and shows the server's error at its field", async () => {
    const fields = { action: "Дія задовга." };
    await openBoard(shotView(), { [EDIT]: [() => apiError(400, "Помилка в полях.", fields)] });
    press("Редагувати шот 1");
    type("Дія", "Maya sits.");
    press("Зберегти");

    expect(await screen.findByText("Дія задовга.")).toBeTruthy();
    expect(field("Дія").value).toBe("Maya sits.");
    expect(field("Дія").getAttribute("aria-invalid")).toBe("true");
  });

  it("opens over the card, which stays as it was", async () => {
    await openBoard(shotView());
    const before = card().innerHTML;
    press("Редагувати шот 1");

    expect(within(screen.getByRole("dialog")).getByRole("form")).toBeTruthy();
    expect(document.querySelector("article")?.innerHTML).toBe(before);
  });

  it("shows neither the line nor its limit in a silent shot, and keeps the typed line", async () => {
    await openBoard(shotView());
    press("Редагувати шот 1");
    type("Репліка", "Wait for me.");
    expect(screen.getByText("3/7")).toBeTruthy();

    type("Хто говорить", "");
    expect(screen.queryByLabelText("Репліка")).toBeNull();
    expect(within(screen.getByRole("form")).queryByText(/^\d+\/\d+$/)).toBeNull();

    type("Хто говорить", "claire");
    expect(field("Репліка").value).toBe("Wait for me.");
  });

  it.each([
    ["Escape", () => fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" })],
    ["the cross", () => press("Закрити")],
  ])("%s closes at once without changes, and asks with them", async (_, close) => {
    await openBoard(shotView());
    press("Редагувати шот 1");
    close();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button("Редагувати шот 1")));

    press("Редагувати шот 1");
    type("Дія", "Maya sits.");
    close();
    expect(within(screen.getByRole("alertdialog")).getByText("Зміни буде втрачено")).toBeTruthy();
    press("Продовжити редагування");
    await waitFor(() => expect(field("Дія").value).toBe("Maya sits."));

    close();
    press("Не зберігати");
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
    press("Редагувати шот 1");
    expect(field("Дія").value).toBe(shotView().action);
  });
});
