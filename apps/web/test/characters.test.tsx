// @vitest-environment jsdom
import type { Character } from "@storyboard/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const CREATE = "POST /api/characters";
const EDIT = "PATCH /api/characters/maya";
const MAYA = { id: "maya", name: "Maya", look: "28, brown eyes", outfit: "red silk slip dress" };
const WAITER = { id: "w", name: "Waiter", look: "50, grey hair", outfit: "black vest" };

type Routes = Parameters<typeof fakeServer>[0];

async function open(path: "/new" | "/scenes/scene-1", routes: Routes = {}, shot = shotView()) {
  const server = fakeServer({
    ...baseRoutes,
    "GET /api/scenes/scene-1": [() => json(sceneDetail("ready", { shots: [shot] }))],
    ...routes,
  });
  window.history.replaceState(null, "", path);
  render(<App client={createQueryClient()} />);
  await screen.findByRole("button", { name: /^Редагувати персонажа Maya/ });

  return server;
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const field = (name: string) => screen.getByLabelText<HTMLTextAreaElement>(name);
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const isClosed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const send = (characters: Character[]) =>
  act(() => FakeEventSource.last.send({ type: "characters.updated", data: { characters } }));

function fill({ name, look, outfit }: Character) {
  type("Ім'я", name);
  type("Зовнішність", look);
  type("Початковий одяг", outfit);
}

beforeEach(() => {
  stubBrowser();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(["/new", "/scenes/scene-1"] as const)("characters on %s", (path) => {
  it("creates one", async () => {
    const server = await open(path, { [CREATE]: [() => json(WAITER, 201)] });
    press("Створити персонажа");
    const isBoard = path !== "/new";
    expect(document.activeElement).toBe(field("Ім'я"));
    expect(screen.queryByText(/У цій сцені його можна додати/) !== null).toBe(isBoard);
    fill(WAITER);
    press("Зберегти");

    await isClosed();
    const { id: _, ...fields } = WAITER;
    expect(server.bodies(CREATE)).toEqual([fields]);
    const label = `Редагувати персонажа Waiter${isBoard ? " (немає в цій сцені)" : ""}`;
    expect(screen.getByRole("button", { name: label })).toBeTruthy();
    expect(document.querySelector("[data-kind]") !== null).toBe(isBoard);
  });

  it("sends only what was changed", async () => {
    const saved = { ...MAYA, look: "29, brown eyes" };
    const server = await open(path, { [EDIT]: [() => json(saved)] });
    press("Редагувати персонажа Maya");
    type("Зовнішність", " 29,  brown\neyes ");
    press("Зберегти");

    await isClosed();
    expect(server.bodies(EDIT)).toEqual([{ look: "29, brown eyes" }]);
    press("Редагувати персонажа Maya");
    expect(field("Зовнішність").value).toBe("29, brown eyes");
  });
});

it("asks for every field of a new character", async () => {
  const server = await open("/new");
  press("Створити персонажа");
  type("Ім'я", "Waiter");
  press("Зберегти");

  expect(screen.getByText("Опишіть зовнішність")).toBeTruthy();
  expect(document.activeElement).toBe(field("Зовнішність"));
  expect(field("Початковий одяг").getAttribute("aria-invalid")).toBe("true");
  expect(field("Ім'я").getAttribute("aria-invalid")).toBe("false");
  expect(server.count(CREATE)).toBe(0);
});

it("shows a taken name at its field and keeps the text", async () => {
  const message = "Персонаж з таким іменем уже є";
  await open("/new", { [CREATE]: [() => apiError(409, message, { name: message })] });
  press("Створити персонажа");
  fill({ ...WAITER, name: "maya" });
  // The name has the focus from the start.
  screen.getByRole("button", { name: "Зберегти" }).focus();
  press("Зберегти");

  const note = await screen.findByText(message);
  expect(field("Ім'я").getAttribute("aria-describedby")).toBe(note.id);
  await waitFor(() => expect(document.activeElement).toBe(field("Ім'я")));
  expect(field("Зовнішність").value).toBe(WAITER.look);
});

it("keeps the typed text when another tab saves, and tells about the same field", async () => {
  await open("/new");
  press("Редагувати персонажа Maya");
  type("Зовнішність", "My text");
  send([{ ...MAYA, look: "Their look", outfit: "Their outfit" }]);

  expect(await screen.findByText("Змінено в іншому вікні: Their look")).toBeTruthy();
  expect(field("Зовнішність").value).toBe("My text");
  expect(field("Початковий одяг").value).toBe("Their outfit");
});

it.each(["Закрити", "Скасувати"])("asks before typed text is lost with %s", async (name) => {
  await open("/new");
  press("Створити персонажа");
  press(name);
  await isClosed();

  press("Створити персонажа");
  type("Ім'я", "Waiter");
  press(name);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  press("Продовжити редагування");
  await waitFor(() => expect(field("Ім'я").value).toBe("Waiter"));
});

describe("the row on the board", () => {
  const person = (id: string, name = id): Character => ({ id, name, look: "l", outfit: "o" });
  const cast = (n: number) => Array.from({ length: n }, (_, i) => person(`P${i + 1}`));
  const inShot = (ids: string[]) => shotView({ characters: ids, line: null });

  const names = () =>
    screen
      .queryAllByRole("button", { name: /^Редагувати персонажа/ })
      .map(({ textContent }) => textContent);
  const more = () => screen.queryByRole("button", { name: /^Усі персонажі/ });
  const openList = () => fireEvent.keyDown(more() as HTMLElement, { key: "Enter" });
  const list = () => within(screen.getByRole("menu"));

  async function openBoard(ids: string[], characters: Character[], routes: Routes = {}) {
    const server = fakeServer({
      ...baseRoutes,
      "GET /api/characters": [() => json(characters)],
      "GET /api/scenes/scene-1": [() => json(sceneDetail("ready", { shots: [inShot(ids)] }))],
      ...routes,
    });
    window.history.replaceState(null, "", "/scenes/scene-1");
    render(<App client={createQueryClient()} />);
    await screen.findByRole("button", { name: "Створити персонажа" });
    return server;
  }

  it.each([
    [["P1", "P2", "P3"], 3, ["P1", "P2", "P3"], undefined],
    [["P2", "P1"], 2, ["P2", "P1"], undefined],
    [["P3"], 3, ["P3", "P1", "P2"], undefined],
    [["P4", "P2"], 5, ["P4", "P2", "P1"], "+2"],
    [[], 2, ["P1", "P2"], undefined],
    [["P1", "P2", "P3", "P4"], 4, ["P1", "P2", "P3"], "+1"],
    [["P3", "P4", "P1", "P2"], 7, ["P3", "P4", "P1"], "+4"],
  ])("for %j of %i shows %j and %s", async (ids, all, shown, count) => {
    await openBoard(ids, cast(all));
    await waitFor(() => expect(names()).toEqual(shown));
    expect(more()?.textContent).toBe(count);
  });

  it("tells who is not in the scene, and opens them like the others", async () => {
    await openBoard(["P1"], cast(2));
    const outside = await screen.findByRole("button", {
      name: "Редагувати персонажа P2 (немає в цій сцені)",
    });
    expect(outside.title).toBe("Редагувати персонажа P2 (немає в цій сцені)");
    const muted = (name: string) => screen.getByText(name).classList.contains("text-muted-foreground");
    expect([muted("P1"), muted("P2")]).toEqual([false, true]);
    fireEvent.click(outside);
    expect(field("Ім'я").value).toBe("P2");
  });

  it("has a text only when there is nobody at all", async () => {
    await openBoard([], []);
    expect(screen.getByText("Немає в шотах")).toBeTruthy();
    expect(names()).toEqual([]);
    expect(more()).toBeNull();
  });

  it("lists everyone by groups and opens the chosen one", async () => {
    await openBoard(["P2", "WAITER"], cast(3));
    expect(await screen.findByTitle("WAITER, немає у списку")).toBeTruthy();
    await waitFor(() => expect(more()).toBeTruthy());
    openList();
    expect(screen.getByRole("menu").textContent).toBe(
      "P2WAITERнемає у спискуНе в сценіP1P3Створити персонажа",
    );
    expect(list().queryByRole("menuitem", { name: /WAITER/ })).toBeNull();

    fireEvent.click(
      list().getByRole("menuitem", { name: "Редагувати персонажа P3 (немає в цій сцені)" }),
    );
    expect(screen.queryByRole("menu")).toBeNull();
    expect(field("Ім'я").value).toBe("P3");
    press("Скасувати");
    await isClosed();
    await waitFor(() => expect(document.activeElement).toBe(more()));
  });

  it.each(["row", "list"])("creates from the %s, says so and counts the new one", async (from) => {
    await openBoard(["P1"], cast(4), { [CREATE]: [() => json(WAITER, 201)] });
    await waitFor(() => expect(more()?.textContent).toBe("+1"));
    if (from === "row") {
      const button = screen.getByRole("button", { name: "Створити персонажа" });
      button.focus();
      fireEvent.click(button);
    } else {
      openList();
      fireEvent.click(list().getByRole("menuitem", { name: "Створити персонажа" }));
    }
    fill(WAITER);
    press("Зберегти");

    await isClosed();
    expect(screen.getByText("Персонажа Waiter створено")).toBeTruthy();
    expect(more()?.textContent).toBe("+2");
    const next = from === "row" ? screen.getByRole("button", { name: "Створити персонажа" }) : more();
    await waitFor(() => expect(document.activeElement).toBe(next));
  });
});

describe("a character the AI has made up", () => {
  const PATCH = "PATCH /api/shots/shot-1";
  const issue = { code: "unknown_character" as const, message: "Персонажа «WAITER» немає у списку" };
  const line = { speaker: "WAITER", text: "Wine?" };
  const form = () => within(screen.getByRole("form"));
  const save = () => form().getByRole<HTMLButtonElement>("button", { name: "Зберегти" });

  it("is replaced in the frame and in the line once there is such a character", async () => {
    const shot = shotView({ characters: ["maya", "WAITER"], line, issues: [issue] });
    const server = await open(
      "/scenes/scene-1",
      { [PATCH]: [() => json(shotView({ version: 2 }))] },
      shot,
    );
    press("Виправити шот");
    expect(form().getByText(issue.message)).toBeTruthy();
    expect(form().queryByRole("button", { name: /^Замінити/ })).toBeNull();

    send([MAYA, WAITER]);
    const replace = await form().findByRole("button", { name: "Замінити на Waiter" });
    expect(form().queryByText(issue.message)).toBeNull();
    expect(form().queryByLabelText("WAITER")).toBeNull();
    expect(save().disabled).toBe(true);
    expect(form().getByText("Щоб зберегти, замініть невідомого персонажа")).toBeTruthy();

    fireEvent.click(replace);
    expect(form().queryByText("Щоб зберегти, замініть невідомого персонажа")).toBeNull();
    expect(form().queryByRole("button", { name: /^Замінити/ })).toBeNull();
    expect(form().getByLabelText<HTMLInputElement>("Waiter").checked).toBe(true);
    expect(server.count(PATCH)).toBe(0);

    fireEvent.click(save());
    await waitFor(() =>
      expect(server.bodies(PATCH)).toEqual([
        { characters: ["maya", "w"], line: { speaker: "w", text: "Wine?" } },
      ]),
    );
  });

  it("is replaced also when it only speaks", async () => {
    await open("/scenes/scene-1", {}, shotView({ line, issues: [issue] }));
    press("Виправити шот");
    send([MAYA, WAITER]);
    fireEvent.click(await form().findByRole("button", { name: "Замінити на Waiter" }));
    expect(form().getByLabelText<HTMLSelectElement>("Хто говорить").value).toBe("w");
    expect(form().getByLabelText<HTMLInputElement>("Waiter").checked).toBe(false);
    expect(save().disabled).toBe(false);
  });
});
