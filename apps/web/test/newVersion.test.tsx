// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  sceneItem,
  sceneList,
  shotView,
  stubBrowser,
} from "./fakes.ts";

const SCENE = "GET /api/scenes/scene-1";
const CREATE = "POST /api/scenes";
const TEXT = "INT. ROOFTOP\nMaya waits.";
const NOTE = "Буде створено нову сцену. Поточна залишиться без змін.";
const FROM = "/new?from=scene-1";
const SAMPLE = "Вставити приклад";
const LABEL = "Змінити текст і розбити заново";

const ready = () => json(sceneDetail("ready", { shots: [shotView()] }));
const list = () => json(sceneList([sceneItem("scene-1"), sceneItem("scene-2")]));

function open(path: string, routes: Parameters<typeof fakeServer>[0] = {}) {
  const server = fakeServer({
    ...baseRoutes,
    "GET /api/scenes?archived=false": [list],
    [SCENE]: [ready],
    ...routes,
  });
  window.history.replaceState(null, "", path);
  render(<App client={createQueryClient()} />);
  return server;
}

const field = () => screen.getByLabelText<HTMLTextAreaElement>("Сцена");
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const address = () => window.location.pathname + window.location.search;
const isFilled = () => waitFor(() => expect(field().value).toBe(TEXT));

async function chooseNewVersion(id: string) {
  const name = `Дії зі сценою Scene ${id}`;
  fireEvent.keyDown(await screen.findByRole("button", { name }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Нова версія" }));
}

beforeEach(() => {
  stubBrowser();
  localStorage.setItem("sidebar-rail", "false");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("opens the text of the scene from its card and splits it as a new scene", async () => {
  const created = sceneDetail("processing", { id: "scene-9" });
  const server = open("/scenes/scene-1", {
    [CREATE]: [() => json(created)],
    "GET /api/scenes/scene-9": [() => json(created)],
  });
  fireEvent.click(await screen.findByRole("button", { name: LABEL }));

  await isFilled();
  expect(address()).toBe(FROM);
  expect(document.activeElement).toBe(field());
  expect(screen.getByText(NOTE)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Нова версія сцени" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: SAMPLE })).toBeNull();

  type(`${TEXT}\nClaire enters.`);
  press("Розбити на шоти");
  await waitFor(() => expect(address()).toBe("/scenes/scene-9"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  // The old scene was only read.
  const writes = server.calls.filter(({ route }) => !route.startsWith("GET "));
  expect(writes.map(({ route }) => route)).toEqual([CREATE]);
  expect(server.bodies(CREATE)).toEqual([{ sourceText: `${TEXT}\nClaire enters.` }]);
});

it("fills the form after a reload, and takes the text unchanged", async () => {
  const answer = deferred<Response>();
  open(FROM, { [SCENE]: [() => answer.promise] });
  expect(field().readOnly).toBe(true);

  answer.resolve(ready());
  await isFilled();
  expect(field().readOnly).toBe(false);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Розбити на шоти" }).disabled).toBe(
    false,
  );
});

it("says nothing about a current scene in the plain form", () => {
  open("/new");
  expect(field().value).toBe("");
  expect(screen.queryByText(NOTE)).toBeNull();
  expect(screen.getByRole("heading", { name: "Нова сцена" })).toBeTruthy();
});

it.each([
  ["/new", ""],
  ["/scenes/scene-1", TEXT],
])("offers the example on %s only while the field is empty", async (path, text) => {
  open(path, { [SCENE]: [() => json(sceneDetail("failed"))] });
  await waitFor(() => expect(field().value).toBe(text));
  const sample = () => screen.queryByRole("button", { name: SAMPLE });

  type("My own scene");
  expect(sample()).toBeNull();
  type("");
  press(SAMPLE);
  expect(field().value).not.toBe("");
  expect(sample()).toBeNull();
  expect(document.activeElement).toBe(field());
});

it("does not ask when there is only the example", async () => {
  open("/new");
  press(SAMPLE);
  expect(field().value).not.toBe("");
  await chooseNewVersion("scene-1");
  await isFilled();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("is a plain empty form when the scene is gone", async () => {
  open(FROM, { [SCENE]: [() => apiError(404, "Сцену не знайдено")] });
  await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull());
  expect([field().value, field().readOnly]).toEqual(["", false]);
  expect(screen.queryByRole("alert", { name: /./ })).toBeNull();
});

it("tells when the text could not be read, and reads it again", async () => {
  open(FROM, { [SCENE]: [() => apiError(400, "Помилка сервера."), ready] });
  expect(await screen.findByText("Не вдалося завантажити текст сцени")).toBeTruthy();
  press("Спробувати ще раз");
  await isFilled();
  expect(screen.queryByText("Не вдалося завантажити текст сцени")).toBeNull();
});

it("asks before typed text is replaced", async () => {
  open("/new");
  type("My own scene");
  await chooseNewVersion("scene-1");

  expect(await screen.findByRole("alertdialog")).toBeTruthy();
  expect(field().value).toBe("My own scene");
  press("Продовжити редагування");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect([address(), field().value]).toEqual(["/new", "My own scene"]);

  await chooseNewVersion("scene-1");
  await screen.findByRole("alertdialog");
  press("Не зберігати");
  await isFilled();
  expect(address()).toBe(FROM);
});

it("does not ask when nothing was typed, also between two scenes", async () => {
  const other = sceneDetail("ready", { id: "scene-2" });
  const second = { ...other, scene: { ...other.scene, sourceText: "INT. BAR" } };
  open(FROM, { "GET /api/scenes/scene-2": [() => json(second)] });
  await isFilled();

  await chooseNewVersion("scene-2");
  await waitFor(() => expect(field().value).toBe("INT. BAR"));
  fireEvent.click(screen.getByRole("link", { name: "Нова сцена" }));
  await waitFor(() => expect(field().value).toBe(""));
  expect(address()).toBe("/new");
});

it("keeps the untouched text when the scene is deleted meanwhile", async () => {
  const health = (configured: boolean) => () => json({ status: "ok", llm: { configured } });
  const server = open(FROM, {
    [SCENE]: [ready, () => apiError(404, "Сцену не знайдено")],
    "GET /api/health": [health(true), health(false)],
  });
  await isFilled();
  const data = { sceneId: "scene-1", archivedCount: 0 };
  act(() => FakeEventSource.last.send({ type: "scene.deleted", data }));
  act(() => FakeEventSource.last.connect());

  // The news about the key draws the page again, and it finds out that the scene is gone.
  await waitFor(() => expect(server.count(SCENE)).toBe(2));
  await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull());
  expect(field().value).toBe(TEXT);
});

describe("a scene that could not be split", () => {
  const failed = () => json(sceneDetail("failed"));
  const leave = () => fireEvent.click(screen.getByRole("link", { name: "Налаштування" }));
  const openFailed = async (routes: Parameters<typeof fakeServer>[0] = {}) => {
    open("/scenes/scene-1", { [SCENE]: [failed], ...routes });
    await isFilled();
  };

  it("asks before its changed text is lost", async () => {
    await openFailed();
    type(`${TEXT}\nClaire enters.`);
    leave();
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    press("Продовжити редагування");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect([address(), field().value]).toEqual(["/scenes/scene-1", `${TEXT}\nClaire enters.`]);
  });

  it("does not ask when the text is the same", async () => {
    await openFailed();
    type(`${TEXT}!`);
    type(TEXT);
    leave();
    await waitFor(() => expect(address()).toBe("/settings"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("does not ask after a successful retry", async () => {
    await openFailed({
      [SCENE]: [failed, ready],
      "POST /api/scenes/scene-1/breakdown": [() => json(sceneDetail("processing"))],
    });
    press("Спробувати ще раз");
    await screen.findByRole("article");
    leave();
    await waitFor(() => expect(address()).toBe("/settings"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("the explanation of the app", () => {
  const LIST = "GET /api/scenes?archived=false";
  const intro = () => screen.queryByText(/^Вставте текст сцени\. AI/);

  it("is shown while there are no scenes, and stays when the first one appears", async () => {
    open("/new", { [LIST]: [() => json(sceneList([]))] });
    await waitFor(() => expect(intro()).toBeTruthy());

    const { scene } = sceneDetail("processing");
    const data = { sceneId: scene.id, scene, progress: { approved: 0, total: 0 }, archivedCount: 0 };
    act(() => FakeEventSource.last.send({ type: "scene.updated", data }));
    await screen.findByRole("button", { name: /^Дії зі сценою/ });
    expect(intro()).toBeTruthy();
  });

  it("keeps its place in every state, so the form does not move", async () => {
    const above = () => {
      const [title, place, ...rest] = screen.getByRole("main").children;
      return { tags: [title, place].map((e) => [e?.tagName, e?.className]), rest: rest.length };
    };
    open("/new", { [LIST]: [() => json(sceneList([]))] });
    const before = above();
    expect(before.tags[1]?.[1]).toContain("min-h-5");
    expect(intro()).toBeNull();
    await waitFor(() => expect(intro()).toBeTruthy());
    expect(above()).toEqual(before);

    cleanup();
    open(FROM);
    await isFilled();
    expect(above()).toEqual(before);
  });

  it.each([
    ["has not come", () => deferred<Response>().promise],
    ["cannot be read", () => apiError(500, "Oops")],
  ])("does not keep the form waiting when the list %s", async (_, answer) => {
    const server = open("/new", { [LIST]: [answer] });
    await waitFor(() => expect(server.count(LIST)).toBeGreaterThan(0));
    type("My own scene");
    expect(field().value).toBe("My own scene");
    expect(screen.getByRole("main").className).not.toContain("invisible");
    expect(intro()).toBeNull();
  });

  it.each([
    ["with a scene", "/new", sceneList([sceneItem("scene-1")])],
    ["with an archived scene", "/new", { ...sceneList([]), archivedCount: 1 }],
    ["in a new version", FROM, sceneList([])],
  ])("is hidden %s", async (_, path, scenes) => {
    open(path, { [LIST]: [() => json(scenes)] });
    // The archive's number comes with the list.
    await screen.findByRole("button", { name: `Архів${scenes.archivedCount}` });
    expect(intro()).toBeNull();
  });
});
