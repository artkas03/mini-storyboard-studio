import { type ServerEvent, serverEventSchema } from "@storyboard/shared";
import { ServerResponse } from "node:http";
import { type AddressInfo, createServer } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmClient } from "../src/breakdown/llm.ts";
import { type Db, openDb } from "../src/db/open.ts";
import { EventBus } from "../src/events/bus.ts";
import { type RunningServer, startServer } from "../src/start.ts";
import { addScene, heldGenerator, noImages } from "./fixtures/generation.ts";
import { ROOFTOP_SCENE, toAnswer, validShots } from "./fixtures/rooftop.ts";

let db: Db;
let server: RunningServer | undefined;
let baseUrl: string;
let held: ReturnType<typeof heldGenerator>;

beforeEach(() => {
  db = openDb(":memory:");
  held = heldGenerator();
});

afterEach(async () => {
  vi.restoreAllMocks();
  held.endWhenCancelled();
  await server?.close();
  server = undefined;
});

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));

  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));

  return port;
}

async function start(generate: LlmClient["generate"]): Promise<void> {
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}/api`;
  server = await startServer({
    port,
    openDatabase: () => db,
    llm: { generate },
    llmConfigured: true,
    imageGenerator: held.generator,
    images: noImages,
    logLevel: "silent",
  });
}

/** Reads the stream as a browser does: by event name and data, ignoring comments. */
async function connect() {
  const abort = new AbortController();
  const response = await fetch(`${baseUrl}/events`, { signal: abort.signal });
  const events: ServerEvent[] = [];

  const ended = readEvents(response, events).catch(() => {});
  return { response, events, ended, disconnect: () => abort.abort() };
}

async function readEvents(response: Response, events: ServerEvent[]): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";

  for await (const chunk of response.body!) {
    buffer += decoder.decode(chunk as Uint8Array, { stream: true });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop()!;

    for (const block of blocks) {
      const match = /^event: (.+)\ndata: (.+)$/.exec(block);
      if (match) events.push(serverEventSchema.parse({ type: match[1], data: JSON.parse(match[2]!) }));
    }
  }
}

const ANY_EVENT: ServerEvent = { type: "queue.updated", data: { items: [] } };

const post = (path: string, body?: object) =>
  fetch(`${baseUrl}${path}`, {
    method: "POST",
    ...(body && {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });

const sceneStatuses = (events: ServerEvent[]) =>
  events.flatMap((e) =>
    e.type === "scene.updated" ? [[e.data.scene.breakdownStatus, e.data.progress.total]] : [],
  );

describe("GET /api/events", () => {
  it("reports a new scene and its finished breakdown", async () => {
    await start(async () => toAnswer(validShots()));
    const { response, events } = await connect();
    expect(response.headers.get("content-type")).toContain("text/event-stream");

    await post("/scenes", { sourceText: ROOFTOP_SCENE });

    await vi.waitFor(() =>
      expect(sceneStatuses(events)).toEqual([
        ["processing", 0],
        ["ready", validShots().length],
      ]),
    );
  });

  it("reports a failed breakdown and its retry", async () => {
    await start(() => Promise.reject(new Error("Broken")));
    const { events } = await connect();
    const created = await post("/scenes", { sourceText: ROOFTOP_SCENE });
    const { scene } = (await created.json()) as { scene: { id: string } };
    await vi.waitFor(() => expect(sceneStatuses(events)).toHaveLength(2));

    await post(`/scenes/${scene.id}/breakdown`);

    await vi.waitFor(() =>
      expect(sceneStatuses(events).map(([status]) => status)).toEqual([
        "processing",
        "failed",
        "processing",
        "failed",
      ]),
    );
  });

  it("reports takes to every client, and a client that left does not matter", async () => {
    await start(() => Promise.reject(new Error("Unexpected")));
    const [shot] = addScene(db, "s", 1);
    const [first, second, gone] = [await connect(), await connect(), await connect()];
    gone.disconnect();
    await gone.ended;

    await post(`/shots/${shot}/takes`);
    held.started[0]!.succeed();

    for (const { events } of [first, second]) {
      await vi.waitFor(() =>
        expect(events.at(-1)).toEqual({ type: "queue.updated", data: { items: [] } }),
      );
      const takes = events.flatMap((e) => (e.type === "shot.updated" ? [e.data.shot.takes] : []));
      expect(takes.map(([take]) => take!.status)).toEqual(["queued", "generating", "done"]);
    }
  });

  it("stops writing to a client that disconnected", async () => {
    const subscribe = vi.spyOn(EventBus.prototype, "subscribe");
    await start(() => Promise.reject(new Error("Unexpected")));
    const { disconnect, ended } = await connect();
    const bus = subscribe.mock.contexts[0] as EventBus;
    const write = vi.spyOn(ServerResponse.prototype, "write");

    bus.publish(ANY_EVENT);
    expect(write).toHaveBeenCalledTimes(1);

    disconnect();
    await ended;
    await vi.waitFor(() => {
      write.mockClear();
      bus.publish(ANY_EVENT);
      expect(write).not.toHaveBeenCalled();
    });
  });

  it("does not write to a stream that the stopping server has closed", async () => {
    const subscribe = vi.spyOn(EventBus.prototype, "subscribe");
    await start(() => Promise.reject(new Error("Unexpected")));
    const { ended } = await connect();
    const bus = subscribe.mock.contexts[0] as EventBus;

    const errors: Error[] = [];
    const end = ServerResponse.prototype.end;
    const ending = vi.spyOn(ServerResponse.prototype, "end").mockImplementation(function (
      this: ServerResponse,
    ) {
      this.on("error", (error) => errors.push(error));
      end.call(this, undefined, "utf8");
      bus.publish(ANY_EVENT);
      return this;
    });

    await server!.close();
    server = undefined;
    await ended;

    expect(ending).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([]);
  });

  it("ends when the server stops, without holding it", async () => {
    await start(() => Promise.reject(new Error("Unexpected")));
    const { ended } = await connect();

    const startedAt = Date.now();
    await server!.close();
    server = undefined;
    await ended;

    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });
});
