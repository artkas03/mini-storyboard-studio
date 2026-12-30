// @vitest-environment jsdom
import { DEFAULT_SETTINGS } from "@storyboard/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { createQueryClient } from "../src/store/queries.ts";
import { apiError, baseRoutes, deferred, fakeServer, json, model, stubBrowser } from "./fakes.ts";

const LIST = "GET /api/models";
const CREATE = "POST /api/models";
const EDIT_PRO = "PATCH /api/models/pro";
const EDIT_SAVED = `PATCH /api/models/${DEFAULT_SETTINGS.llmModelId}`;
const DELETE = "DELETE /api/models/pro";
const SAVE = "PUT /api/settings";

const flash = model(DEFAULT_SETTINGS.llmModelId, "Gemini Flash");
const pro = model("pro", "Gemini Pro");
const both = () => json([flash, pro]);

async function open(routes: Parameters<typeof fakeServer>[0] = {}) {
  const server = fakeServer({ ...baseRoutes, [LIST]: [both], ...routes });
  window.history.replaceState(null, "", "/settings");
  render(<App client={createQueryClient()} />);
  await waitFor(() => expect(picker().textContent).toBe("Gemini Flashgemini-flash"));

  return server;
}

const picker = () => screen.getByLabelText<HTMLButtonElement>("Модель Gemini");
const openList = () => fireEvent.keyDown(picker(), { key: "Enter" });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });

async function choose(role: "menuitem" | "menuitemradio", name: string | RegExp) {
  openList();
  fireEvent.click(await screen.findByRole(role, { name }));
}

async function add(title: string, name: string) {
  await choose("menuitem", "Додати модель");
  await screen.findByRole("dialog");
  type("Назва", title);
  type("Модель у Gemini", name);
  press("Додати");
}

async function edit(title: string) {
  await choose("menuitem", `Змінити модель ${title}`);
  await screen.findByRole("dialog", { name: "Змінити модель" });
}

const isClosed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const CHECKING = "Перевіряємо модель у Google…";
const NEXT = "Діятиме з наступної розбивки";

beforeEach(() => {
  stubBrowser();
  localStorage.clear();
});

afterEach(() => {
  for (const button of screen.queryAllByRole("button", { name: "Закрити сповіщення" })) {
    fireEvent.click(button);
  }
  cleanup();
  vi.unstubAllGlobals();
});

it("saves the chosen model with the other settings", async () => {
  const saved = { ...DEFAULT_SETTINGS, llmModelId: "pro" };
  const server = await open({ [SAVE]: [() => json(saved)] });
  await choose("menuitemradio", /Gemini Pro/);
  await waitFor(() => expect(picker().textContent).toContain("Gemini Pro"));
  expect(server.count(SAVE)).toBe(0);

  press("Зберегти");
  expect(await screen.findByText("Збережено")).toBeTruthy();
  expect(server.bodies(SAVE)).toEqual([saved]);
});

it("waits for the check with locked fields, then chooses the new model", async () => {
  const answer = deferred<Response>();
  const server = await open({ [CREATE]: [() => answer.promise] });
  await add(" New ", "models/gemini-new");

  await screen.findByText("Перевіряємо модель у Google…");
  expect(field("Назва").readOnly && field("Модель у Gemini").readOnly).toBe(true);
  const button = screen.getByRole("button", { name: "Додати" });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(button);

  answer.resolve(json(model("new", "New"), 201));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(picker().textContent).toBe("Newnew");
  expect(server.bodies(CREATE)).toEqual([{ title: "New", name: "gemini-new" }]);
  expect(server.count(SAVE)).toBe(0);
});

it("shows a refused name at its field, and lets try again when Google is silent", async () => {
  const taken = "Модель з такою назвою вже є";
  const silent = "Google не встиг відповісти";
  await open({
    [CREATE]: [
      () => apiError(409, taken, { name: taken }),
      () => apiError(503, silent),
      () => json(model("new", "New"), 201),
    ],
  });
  await add("New", "gemini-pro");
  const note = await screen.findByText(taken);
  expect(field("Модель у Gemini").getAttribute("aria-describedby")).toBe(note.id);
  await waitFor(() => expect(document.activeElement).toBe(field("Модель у Gemini")));

  type("Модель у Gemini", "gemini-new");
  screen.getByRole("button", { name: "Додати" }).focus();
  press("Додати");
  expect((await screen.findByRole("alert")).textContent).toBe(silent);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Додати" }));
  expect(field("Модель у Gemini").value).toBe("gemini-new");

  press("Додати");
  await waitFor(() => expect(picker().textContent).toBe("Newnew"));
});

it("deletes a model, but never offers it for the saved one", async () => {
  const server = await open({ [DELETE]: [() => new Response(null, { status: 204 })] });
  await choose("menuitemradio", /Gemini Pro/);
  await waitFor(() => expect(picker().textContent).toContain("Gemini Pro"));
  await choose("menuitem", "Видалити модель Gemini Pro");
  expect(await screen.findByText("Видалити модель «Gemini Pro»?")).toBeTruthy();
  press("Скасувати");
  await waitFor(() => expect(document.activeElement).toBe(picker()));
  expect(server.count(DELETE)).toBe(0);

  await choose("menuitem", "Видалити модель Gemini Pro");
  await screen.findByRole("alertdialog");
  press("Видалити");

  expect(await screen.findByText("Модель Gemini Pro видалено")).toBeTruthy();
  expect(server.count(DELETE)).toBe(1);
  // It was chosen, but not saved.
  await waitFor(() => expect(picker().textContent).toContain("Gemini Flash"));
  openList();
  expect(await screen.findAllByRole("menuitemradio")).toHaveLength(1);
  expect(screen.queryByRole("menuitem", { name: /^Видалити/ })).toBeNull();
});

it("closes the question on Escape without deleting", async () => {
  const server = await open({ [DELETE]: [() => new Response(null, { status: 204 })] });
  await choose("menuitem", "Видалити модель Gemini Pro");
  fireEvent.keyDown(await screen.findByRole("alertdialog"), { key: "Escape" });

  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(picker()));
  expect(server.count(DELETE)).toBe(0);
});

it("says why a model was not deleted and reads the list again", async () => {
  const server = await open({ [DELETE]: [() => apiError(409, "Цю модель вибрано в налаштуваннях")] });
  await choose("menuitem", "Видалити модель Gemini Pro");
  expect(await screen.findByText("Видалити модель «Gemini Pro»?")).toBeTruthy();
  press("Видалити");
  expect((await screen.findByRole("alert")).textContent).toContain("Цю модель вибрано в налаштуваннях");
  await waitFor(() => expect(server.count(LIST)).toBeGreaterThan(1));
});

it("shows at the field that the chosen model is gone, and reads the list again", async () => {
  const gone = "Цієї моделі вже немає у списку. Виберіть іншу.";
  const server = await open({
    [LIST]: [both],
    [SAVE]: [() => apiError(400, "Перевірте введені дані", { llmModelId: gone })],
  });
  await choose("menuitemradio", /Gemini Pro/);
  const before = server.count(LIST);
  press("Зберегти");

  expect(await screen.findByText(gone)).toBeTruthy();
  expect(picker().getAttribute("aria-invalid")).toBe("true");
  await waitFor(() => expect(server.count(LIST)).toBeGreaterThan(before));
});

describe("reserve model", () => {
  const reserve = () => screen.getByLabelText<HTMLButtonElement>("Запасна модель");
  const chooseReserve = async (name: string | RegExp) => {
    fireEvent.keyDown(reserve(), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitemradio", { name }));
  };
  const withReserve = { ...DEFAULT_SETTINGS, reserveLlmModelId: "pro" };
  const READ = "GET /api/settings";
  const saveButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Зберегти" });

  it("is saved, and can be turned off again", async () => {
    const server = await open({
      [SAVE]: [() => json(withReserve), () => json(DEFAULT_SETTINGS)],
    });
    expect(reserve().textContent).toBe("Без запасної");
    expect(screen.getByText("Якщо основна перевантажена, не відповідає або вичерпала ліміт")).toBeTruthy();
    await chooseReserve(/Gemini Pro/);
    press("Зберегти");
    await screen.findByText("Збережено");
    expect(reserve().textContent).toContain("Gemini Pro");

    await chooseReserve("Без запасної");
    press("Зберегти");
    await waitFor(() => expect(server.bodies(SAVE)).toEqual([withReserve, DEFAULT_SETTINGS]));
  });

  it("is kept when another setting is saved", async () => {
    const server = await open({ [READ]: [() => json(withReserve)], [SAVE]: [() => json(withReserve)] });
    type("Темп мовлення", "3");
    press("Зберегти");
    await waitFor(() => expect(server.bodies(SAVE)).toEqual([{ ...withReserve, wordsPerSecond: 3 }]));
  });

  it("cannot be the main one, whichever field was changed", async () => {
    await open({ [READ]: [() => json(withReserve)] });
    const error = /Запасна модель має відрізнятися від основної/;
    await choose("menuitemradio", /Gemini Pro/);
    expect(await screen.findByText(error)).toBeTruthy();
    expect(reserve().getAttribute("aria-invalid")).toBe("true");
    expect(picker().getAttribute("aria-invalid")).toBe("false");
    expect(saveButton().disabled).toBe(true);

    await chooseReserve("Без запасної");
    await waitFor(() => expect(screen.queryByText(error)).toBeNull());
    expect(saveButton().disabled).toBe(false);
  });

  it("offers no deletion of either saved one, in both lists", async () => {
    await open({ [READ]: [() => json(withReserve)] });
    for (const list of [picker(), reserve()]) {
      fireEvent.keyDown(list, { key: "Enter" });
      expect(await screen.findAllByRole("menuitem", { name: /^Змінити/ })).toHaveLength(2);
      expect(screen.queryByRole("menuitem", { name: /^Видалити/ })).toBeNull();
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    }
  });

  it("goes back to the saved choice when the chosen one is deleted", async () => {
    await open({ [DELETE]: [() => new Response(null, { status: 204 })] });
    await chooseReserve(/Gemini Pro/);
    await waitFor(() => expect(reserve().textContent).toContain("Gemini Pro"));
    await choose("menuitem", "Видалити модель Gemini Pro");
    await screen.findByRole("alertdialog");
    press("Видалити");
    await waitFor(() => expect(reserve().textContent).toBe("Без запасної"));
  });
});

describe("editing a model", () => {
  it("sends only a new title, without waiting for Google, and keeps the choice", async () => {
    const answer = deferred<Response>();
    const server = await open({ [EDIT_PRO]: [() => answer.promise] });
    await edit("Gemini Pro");
    expect(field("Назва").value).toBe("Gemini Pro");
    expect(field("Модель у Gemini").value).toBe(pro.name);
    type("Назва", " Smart ");
    press("Зберегти");
    await waitFor(() => expect(server.bodies(EDIT_PRO)).toEqual([{ title: "Smart" }]));
    expect(screen.queryByText(CHECKING)).toBeNull();

    answer.resolve(json({ ...pro, title: "Smart" }));
    await isClosed();
    expect(picker().textContent).toContain("Gemini Flash");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Зберегти" }).disabled).toBe(true);
    openList();
    const rows = await screen.findAllByRole("menuitemradio");
    expect(rows.map((row) => row.textContent)).toEqual(["Gemini Flashgemini-flash", `Smart${pro.name}`]);
  });

  it("waits for the check of a new name of the saved one and shows the answer", async () => {
    const answer = deferred<Response>();
    const server = await open({ [EDIT_SAVED]: [() => answer.promise] });
    await edit("Gemini Flash");
    expect(screen.queryByText(NEXT)).toBeNull();
    type("Модель у Gemini", "models/Gemini-Flash");
    expect(screen.getByText(NEXT)).toBeTruthy();
    press("Зберегти");

    expect(await screen.findByText(CHECKING)).toBeTruthy();
    expect(field("Модель у Gemini").readOnly).toBe(true);
    expect(server.bodies(EDIT_SAVED)).toEqual([{ name: "Gemini-Flash" }]);
    answer.resolve(json({ ...flash, name: "from-the-answer" }));
    await isClosed();
    expect(picker().textContent).toBe("Gemini Flashfrom-the-answer");
  });

  it("says nothing about breakdowns for a model that is not in use", async () => {
    await open();
    await edit("Gemini Pro");
    type("Модель у Gemini", "gemini-new");
    expect(screen.queryByText(NEXT)).toBeNull();
  });

  it("closes at once without a request when nothing has changed", async () => {
    const server = await open({ [EDIT_PRO]: [() => json(pro)] });
    await edit("Gemini Pro");
    type("Модель у Gemini", ` models/${pro.name} `);
    press("Зберегти");
    await isClosed();
    expect(server.count(EDIT_PRO)).toBe(0);
  });

  it("shows a taken name at its field and keeps both texts when Google is silent", async () => {
    const taken = "Модель з такою назвою вже є";
    await open({
      [EDIT_PRO]: [
        () => apiError(409, taken, { name: taken }),
        () => apiError(503, "Google не встиг відповісти"),
      ],
    });
    await edit("Gemini Pro");
    type("Назва", "Smart");
    type("Модель у Gemini", "gemini-new");
    screen.getByRole("button", { name: "Зберегти" }).focus();
    press("Зберегти");
    const note = await screen.findByText(taken);
    expect(field("Модель у Gemini").getAttribute("aria-describedby")).toContain(note.id);
    await waitFor(() => expect(document.activeElement).toBe(field("Модель у Gemini")));

    press("Зберегти");
    await screen.findByText("Google не встиг відповісти");
    expect([field("Назва").value, field("Модель у Gemini").value]).toEqual(["Smart", "gemini-new"]);
    press("Скасувати");
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
  });

  it("closes, tells and reads the list again when the model is gone", async () => {
    const server = await open({ [EDIT_PRO]: [() => apiError(404, "Модель не знайдено")] });
    const before = server.count(LIST);
    await edit("Gemini Pro");
    type("Назва", "Smart");
    press("Зберегти");
    await isClosed();
    expect(within(await screen.findByRole("alert")).getByText("Модель не знайдено")).toBeTruthy();
    await waitFor(() => expect(server.count(LIST)).toBeGreaterThan(before));
  });
});
