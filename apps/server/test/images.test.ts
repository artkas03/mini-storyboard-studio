import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { takeImagePath } from "@storyboard/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { EventBus } from "../src/events/bus.ts";
import { Changes } from "../src/events/changes.ts";
import { GenerationQueue } from "../src/generation/queue.ts";
import { queueScene } from "../src/generation/start.ts";
import { runInTime } from "../src/generation/timeLimit.ts";
import { ImageSourceError } from "../src/images/download.ts";
import { createFileImageStore } from "../src/images/store.ts";
import { readShotViews } from "../src/shots/views.ts";
import { addScene, heldGenerator } from "./fixtures/generation.ts";

const IMAGE_URL = "https://example.com/picture";
const MB = 1024 * 1024;

let dir: string;
let db: Db;
let stop: () => Promise<unknown>;

beforeEach(() => {
  dir = path.join(mkdtempSync(path.join(tmpdir(), "storyboard-images-")), "images");
  db = openDb(":memory:");
  stop = async () => {};
});

afterEach(async () => {
  await stop();
  db.close();
  rmSync(path.dirname(dir), { recursive: true, force: true });
});

type Body = ConstructorParameters<typeof Response>[0];

const picture = (body: Body = "picture", type = "image/jpeg", status = 200) =>
  new Response(body, { status, headers: { "content-type": type } });

/** Like a real fetch without an answer: ends only when it is aborted. */
const hangingFetch = () =>
  vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise((_, reject) => {
        init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason));
      }),
  );

const files = () => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const takeOf = (index = 0) => readShotViews(db, "s")[index]!.takes[0]!;

describe("the image store", () => {
  const save = (fetchImage: typeof fetch) =>
    createFileImageStore({ dir, fetchImage }).save("take", IMAGE_URL, new AbortController().signal);

  it("keeps the image and its type", async () => {
    await save(async () => picture("bytes", "image/png; charset=x"));

    const store = createFileImageStore({ dir });
    expect(await store.read("take")).toEqual({
      bytes: Buffer.from("bytes"),
      contentType: "image/png",
    });
    expect(files()).toEqual(["take.png"]);
  });

  it.each<[string, () => Response]>([
    ["an error answer", () => picture("no", "image/jpeg", 500)],
    ["a page instead of an image", () => picture("<html>", "text/html")],
    ["an SVG, which can carry scripts", () => picture("<svg>", "image/svg+xml")],
    ["an empty image", () => picture("")],
    ["an image that is too large", () => picture(new Uint8Array(20 * MB + 1))],
  ])("refuses %s and leaves no file", async (_case, answer) => {
    await expect(save(async () => answer())).rejects.toBeInstanceOf(ImageSourceError);
    expect(files()).toEqual([]);
  });

  it("gives a file its final name only when it is complete", async () => {
    // The temporary name is taken by a folder, so the image cannot be written.
    mkdirSync(path.join(dir, "take.jpg.tmp"), { recursive: true });

    await expect(save(async () => picture())).rejects.toThrow();

    expect(files()).toEqual(["take.jpg.tmp"]);
    expect(await createFileImageStore({ dir }).read("take")).toBeNull();
  });

  it("removes the unfinished file when the image cannot get its final name", async () => {
    mkdirSync(path.join(dir, "take.jpg"), { recursive: true });

    await expect(save(async () => picture())).rejects.toThrow();

    expect(files()).toEqual(["take.jpg"]);
  });

  it("keeps no image that is not needed any more when it is written", async () => {
    const limit = new AbortController();
    const fetchImage = async () => {
      limit.abort(new Error("Too late"));
      return picture();
    };

    const saving = createFileImageStore({ dir, fetchImage }).save("take", IMAGE_URL, limit.signal);

    await expect(saving).rejects.toThrow("Too late");
    expect(files()).toEqual([]);
  });

  it("removes the image of one take only, and a missing one is no error", async () => {
    await save(async () => picture("bytes", "image/webp"));
    writeFileSync(path.join(dir, "other.jpg"), "bytes");
    const store = createFileImageStore({ dir });

    await store.remove("take");
    await store.remove("take");

    expect(files()).toEqual(["other.jpg"]);
  });
});

describe("the time limit", () => {
  const never = new AbortController().signal;

  it("leaves no timer behind", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    try {
      const limit = { timeoutMs: 1_000, cancelled: never, abandoned: never };
      await runInTime(async () => "done", limit);

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

function startQueue(fetchImage: typeof fetch, timeoutMs?: number) {
  const held = heldGenerator();
  const log = { warn: vi.fn(), error: vi.fn() };
  const bus = new EventBus(log);
  const queue = new GenerationQueue(
    db,
    held.generator,
    createFileImageStore({ dir, fetchImage }),
    new Changes(db, bus),
    log,
    { timeoutMs },
  );
  stop = () => queue.stop();

  const start = (shotCount: number) => {
    addScene(db, "s", shotCount);
    queueScene(db, "s");
    queue.takesAdded();
  };

  return { queue, held, log, bus, start };
}

/** Node has no public call for this without a command line flag. */
function garbageCollector(): () => void {
  setFlagsFromString("--expose-gc");
  return runInNewContext("gc") as () => void;
}

describe("the image of a generation", () => {
  it("is on disk before the take is done; until then the take holds its slot", async () => {
    let answer: (response: Response) => void = () => {};
    const fetchImage = () => new Promise<Response>((resolve) => (answer = resolve));
    const { held, bus, start } = startQueue(fetchImage);
    start(4);
    const filesWhenDone: string[][] = [];
    bus.subscribe((event) => {
      if (event.type === "shot.updated" && event.data.shot.takes[0]!.status === "done") {
        filesWhenDone.push(files());
      }
    });

    held.started[0]!.succeed(IMAGE_URL);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(takeOf().status).toBe("generating");
    expect(held.started).toHaveLength(3);

    answer(picture("bytes"));
    await vi.waitFor(() => expect(takeOf().status).toBe("done"));
    expect(filesWhenDone).toEqual([[`${takeOf().id}.jpg`]]);
    expect(takeOf().imageUrl).toBe(IMAGE_URL);
    expect(held.started).toHaveLength(4);
  });

  it.each<[string, typeof fetch]>([
    ["is unreachable", async () => Promise.reject(new TypeError("fetch failed"))],
    ["answers with something else", async () => picture("<html>", "text/html")],
  ])("ends the take with a clear error when its source %s", async (_case, fetchImage) => {
    const { held, start } = startQueue(fetchImage);
    start(4);

    held.started[0]!.succeed(IMAGE_URL);

    await vi.waitFor(() => expect(takeOf().status).toBe("error"));
    expect(takeOf()).toMatchObject({ errorCode: "generation_failed", imageUrl: null });
    expect(takeOf().error).toContain("Не вдалося завантажити зображення");
    expect(held.started).toHaveLength(4);
  });

  it("ends the take with an internal error when our own disk fails", async () => {
    const { held, start } = startQueue(async () => picture());
    writeFileSync(dir, "a file in place of the folder");
    start(1);

    held.started[0]!.succeed(IMAGE_URL);

    await vi.waitFor(() => expect(takeOf()).toMatchObject({ errorCode: "internal" }));
  });

  it.each<[string, RequestListener]>([
    ["never answers", () => {}],
    [
      "stops in the middle",
      (_request, response) => {
        response.writeHead(200, { "content-type": "image/jpeg" });
        response.write("half");
      },
    ],
  ])("cannot hold a slot for ever when its source %s, even with garbage collection", async (_case, listener) => {
    const closed = vi.fn();
    const source = createServer((request, response) => {
      response.on("close", closed);
      listener(request, response);
    }).listen(0, "127.0.0.1");
    await vi.waitFor(() => expect(source.listening).toBe(true));
    const { port } = source.address() as AddressInfo;
    const { held, start } = startQueue((_url, init) => fetch(`http://127.0.0.1:${port}/`, init), 300);
    const collecting = setInterval(garbageCollector(), 50);

    try {
      start(1);
      held.started[0]!.succeed(IMAGE_URL);

      await vi.waitFor(() => expect(takeOf().status).toBe("error"), 2_000);
      expect(takeOf().error).toContain("надто довго");
      expect(files()).toEqual([]);
      // The request itself is cancelled too, not only forgotten.
      await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    } finally {
      clearInterval(collecting);
      source.closeAllConnections();
      source.close();
    }
  });

  it("does not hold a stopping server and leaves nothing in the log", async () => {
    const fetchImage = hangingFetch();
    const { queue, held, log, start } = startQueue(fetchImage);
    start(1);
    held.started[0]!.succeed(IMAGE_URL);
    await vi.waitFor(() => expect(fetchImage).toHaveBeenCalled());

    const stoppedAt = Date.now();
    await queue.stop();

    expect(Date.now() - stoppedAt).toBeLessThan(1_000);
    expect(takeOf().status).toBe("generating");
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });
});

describe("GET /api/takes/:id/image", () => {
  function startApp(fetchImage: typeof fetch) {
    const held = heldGenerator();
    const app = buildApp({
      db,
      llm: { generate: () => Promise.reject(new Error("Unexpected LLM request")) },
      llmConfigured: true,
      imageGenerator: held.generator,
      images: createFileImageStore({ dir, fetchImage }),
      logLevel: "silent",
    });
    stop = () => {
      held.endWhenCancelled();
      return app.close();
    };

    return { held, app, image: (id: string) => app.inject(takeImagePath(id)) };
  }

  /** Done, but without a file, like the takes made before images were stored. */
  function addFinishedTake(): void {
    const [shot] = addScene(db, "s", 1);
    db.prepare(
      `INSERT INTO takes (id, shot_id, shot_version, status, prompt, seed, image_url, created_at)
       VALUES ('old', ?, 1, 'done', 'p', 'seed', ?, '2026-01-01T00:00:00.000Z')`,
    ).run(shot, IMAGE_URL);
  }

  it("serves the stored image, which may be cached but not read as another type", async () => {
    addFinishedTake();
    mkdirSync(dir);
    writeFileSync(path.join(dir, "old.webp"), "bytes");
    const fetchImage = vi.fn<typeof fetch>();
    const { image } = startApp(fetchImage);

    const response = await image("old");

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("bytes");
    expect(response.headers).toMatchObject({
      "content-type": "image/webp",
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    });
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("answers 404 when the file of a finished take is missing", async () => {
    addFinishedTake();
    const fetchImage = vi.fn<typeof fetch>();
    const { image } = startApp(fetchImage);

    const response = await image("old");

    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("not_found");
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown or unfinished take, even if a file exists", async () => {
    addScene(db, "s", 1);
    queueScene(db, "s");
    const { image } = startApp(async () => picture());
    mkdirSync(dir);
    writeFileSync(path.join(dir, `${takeOf().id}.jpg`), "bytes");
    writeFileSync(path.join(dir, "../storyboard.jpg"), "bytes");

    for (const id of [takeOf().id, "none", "../storyboard"]) {
      const response = await image(id);
      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe("not_found");
    }
  });

  it.each(["/api/takes/%zz/image", takeImagePath("a".repeat(500))])(
    "answers a malformed address in the usual error format",
    async (url) => {
      const { app } = startApp(async () => picture());
      const response = await app.inject(url);

      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.statusCode).toBeLessThan(500);
      expect(response.json()).toEqual({
        error: { code: "bad_request", message: "Некоректний запит" },
      });
    },
  );
});
