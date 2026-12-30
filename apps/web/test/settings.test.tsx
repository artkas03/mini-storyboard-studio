// @vitest-environment jsdom
import { DEFAULT_SETTINGS, maxWords } from "@storyboard/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { createQueryClient } from "../src/store/queries.ts";
import {
  baseRoutes,
  FakeEventSource,
  fakeServer,
  json,
  sceneDetail,
  shotView,
  stubBrowser,
} from "./fakes.ts";

const READ = "GET /api/settings";
const SAVE = "PUT /api/settings";
const SCENE = "GET /api/scenes/scene-1";
const MAX = "Максимальна тривалість шота";
const RATE = "Темп мовлення";

async function open(routes: Parameters<typeof fakeServer>[0] = {}, path = "/settings") {
  const server = fakeServer({ ...baseRoutes, ...routes });
  window.history.replaceState(null, "", path);
  render(<App client={createQueryClient()} />);
  if (path === "/settings") await waitFor(() => expect(field(MAX).value).toBe("6"));

  return server;
}

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const save = () => screen.getByRole<HTMLButtonElement>("button", { name: "Зберегти" });

beforeEach(() => {
  stubBrowser();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("saves the changed settings and says so", async () => {
  const saved = { ...DEFAULT_SETTINGS, wordsPerSecond: 3 };
  const server = await open({ [SAVE]: [() => json(saved)] });
  expect(save().disabled).toBe(true);

  type(RATE, "3");
  fireEvent.click(save());

  expect(await screen.findByText("Збережено")).toBeTruthy();
  expect(server.bodies(SAVE)).toEqual([saved]);
  expect(save().disabled).toBe(true);

  type(RATE, "2");
  expect(screen.queryByText("Збережено")).toBeNull();
});

it("explains a wrong value at its field and does not save it", async () => {
  const server = await open();

  type(MAX, "1");
  expect(field(MAX).getAttribute("aria-invalid")).toBe("true");
  const error = document.getElementById(field(MAX).getAttribute("aria-describedby") ?? "");
  expect(error?.textContent).toContain("не може бути меншою");
  expect(save().disabled).toBe(true);

  type(MAX, "");
  expect(error?.textContent).toContain("від 1 до 60");
  fireEvent.submit(screen.getByRole("form"));
  expect(server.count(SAVE)).toBe(0);
});

it("explains the speech rate at its field, with an example that is true, and hides it behind an error", async () => {
  await open();
  const note = document.getElementById(field(RATE).getAttribute("aria-describedby") ?? "");
  const hint = within(note as HTMLElement).getByText(/^Скільки слів персонаж каже за секунду/);
  expect(hint.textContent).toContain(`При 2,5 сл/с шот на 4 с вміщує до ${maxWords(4, 2.5)} слів.`);
  expect(DEFAULT_SETTINGS.wordsPerSecond).toBe(2.5);
  expect(hint.classList.contains("invisible")).toBe(false);

  type(RATE, "50");
  expect(note?.children).toHaveLength(2);
  expect(note?.textContent).toContain("від 0,5 до 10");
  expect(hint.classList.contains("invisible")).toBe(true);
});

it("takes a comma as well as a dot, and saves what is shown", async () => {
  const saved = { ...DEFAULT_SETTINGS, wordsPerSecond: 0.5 };
  const server = await open({ [SAVE]: [() => json(saved)] });

  type(RATE, "0,5");
  expect(field(RATE).value).toBe("0,5");
  fireEvent.click(save());
  expect(await screen.findByText("Збережено")).toBeTruthy();
  expect(server.bodies(SAVE)).toEqual([saved]);
});

it.each([
  [RATE, "1,2,3"],
  [RATE, "1e1"],
  [RATE, "5 s"],
  ["Спроби AI виправити помилку", "1,5"],
])("does not save %s as %j", async (name, value) => {
  await open();
  type(name, value);
  expect(field(name).value).toBe(value);
  expect(field(name).getAttribute("aria-invalid")).toBe("true");
  expect(save().disabled).toBe(true);
});

it("steps a number with the arrow keys", async () => {
  await open();
  expect(field(RATE).value).toBe("2,5");
  fireEvent.keyDown(field(RATE), { key: "ArrowUp" });
  expect(field(RATE).value).toBe("2,6");
});

it("keeps unsaved edits when the settings are read again", async () => {
  const other = { ...DEFAULT_SETTINGS, wordsPerSecond: 4 };
  await open({ [READ]: [() => json(DEFAULT_SETTINGS), () => json(other)] });
  type(MAX, "8");

  act(() => FakeEventSource.last.connect());
  await waitFor(() => expect(field(RATE).value).toBe("4"));
  expect(field(MAX).value).toBe("8");
});

describe("leaving with unsaved changes", () => {
  const leave = () => fireEvent.click(screen.getByRole("link", { name: "Нова сцена" }));
  const unload = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  it("leaves at once when nothing was changed", async () => {
    await open();
    type(RATE, "3");
    type(RATE, "2,5");
    expect(unload()).toBe(false);
    leave();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(window.location.pathname).toBe("/new");
  });

  // The second one cannot be saved, but was typed too.
  it.each(["3", "abc"])("asks after typing %s, and stays or leaves", async (value) => {
    await open();
    type(RATE, value);
    expect(unload()).toBe(true);
    leave();
    fireEvent.click(await screen.findByRole("button", { name: "Продовжити редагування" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(field(RATE).value).toBe(value);
    expect(window.location.pathname).toBe("/settings");

    leave();
    fireEvent.click(await screen.findByRole("button", { name: "Не зберігати" }));
    expect(window.location.pathname).toBe("/new");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(unload()).toBe(false);
  });

  it("does not ask after saving", async () => {
    await open({ [SAVE]: [() => json({ ...DEFAULT_SETTINGS, wordsPerSecond: 3 })] });
    type(RATE, "3");
    fireEvent.click(save());
    await screen.findByText("Збережено");
    expect(unload()).toBe(false);
  });
});

it("checks the open scene again after the limits change", async () => {
  const shot = shotView({ duration: 6 });
  const issue = { code: "duration_out_of_range" as const, message: "Від 2 до 5 с" };
  const saved = { ...DEFAULT_SETTINGS, maxShotDurationSec: 5 };
  const scene = (issues: (typeof issue)[]) =>
    json(sceneDetail("ready", { shots: [{ ...shot, issues }] }));
  await open(
    { [SCENE]: [() => scene([]), () => scene([issue])], [SAVE]: [() => json(saved)] },
    "/scenes/scene-1",
  );
  expect((await screen.findByRole("article")).dataset.status).toBe("idle");

  fireEvent.click(screen.getByRole("link", { name: "Налаштування" }));
  await waitFor(() => expect(field(MAX).value).toBe("6"));
  type(MAX, "5");
  fireEvent.click(save());
  await screen.findByText("Збережено");

  act(() => window.history.back());
  await waitFor(() => expect(screen.getByRole("article").dataset.status).toBe("fix"));
});
