import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createScene, errorMessage, fetchScene } from "../src/api.ts";
import { apiError, fakeServer, json, networkError, sceneDetail } from "./fakes.ts";

const SCENE = "GET /api/scenes/scene-1";
const NO_CONNECTION = "Немає зв'язку із сервером. Спробуйте ще раз.";
const UNEXPECTED = /неочікувану відповідь/;

const load = () => fetchScene("scene-1", new AbortController().signal);
const messageOf = async (request: Promise<unknown>) =>
  errorMessage(await request.then(() => null, (error: unknown) => error));

let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a successful answer", () => {
  it("is returned when it matches the contract", async () => {
    fakeServer({ [SCENE]: [() => json(sceneDetail("ready"))] });

    expect(await load()).toEqual(sceneDetail("ready"));
    expect(logged).not.toHaveBeenCalled();
  });

  it.each([
    ["does not match the contract", () => json({ scene: null })],
    ["is not JSON", () => new Response("<html>")],
  ])("is reported and logged when it %s", async (_case, answer) => {
    fakeServer({ [SCENE]: [answer] });

    expect(await messageOf(load())).toMatch(UNEXPECTED);
    expect(logged).toHaveBeenCalledOnce();
  });

  it("counts as a lost connection when its body breaks off", async () => {
    const broken = new ReadableStream({
      start: (controller) => controller.error(new TypeError("terminated")),
    });
    fakeServer({ [SCENE]: [() => new Response(broken)] });

    expect(await messageOf(load())).toBe(NO_CONNECTION);
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("a failed request", () => {
  it("shows the message from the server", async () => {
    fakeServer({ [SCENE]: [() => apiError(404, "Сцену не знайдено")] });
    expect(await messageOf(load())).toBe("Сцену не знайдено");
  });

  it("prefers the message of the invalid field", async () => {
    fakeServer({
      "POST /api/scenes": [
        () => apiError(400, "Перевірте введені дані", { sourceText: "Вставте текст сцени" }),
      ],
    });
    expect(await messageOf(createScene(""))).toBe("Вставте текст сцени");
  });

  it("says the server is not responding when the dev proxy answers for it", async () => {
    fakeServer({ [SCENE]: [() => new Response("", { status: 502 })] });
    expect(await messageOf(load())).toBe("Сервер не відповідає. Спробуйте ще раз.");
  });

  it("says there is no connection when the network fails", async () => {
    fakeServer({ [SCENE]: [networkError] });
    expect(await messageOf(load())).toBe(NO_CONNECTION);
  });
});
