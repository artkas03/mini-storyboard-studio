import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SceneDetail } from "@storyboard/shared";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmClient } from "../src/breakdown/llm.ts";
import { migrations } from "../src/db/migrations.ts";
import { openDb } from "../src/db/open.ts";
import { PortInUseError, type RunningServer, startServer } from "../src/start.ts";
import { noImages } from "./fixtures/generation.ts";
import { ROOFTOP_SCENE, toAnswer, validShots } from "./fixtures/rooftop.ts";

let dir: string;
let file: string;
let port: number;
let running: RunningServer[];

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "storyboard-start-"));
  file = path.join(dir, "test.db");
  port = await freePort();
  running = [];
});

afterEach(async () => {
  for (const server of running) await server.close();
  rmSync(dir, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));

  const { port: free } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));

  return free;
}

/** Answers only when told to, so a breakdown stays in progress for as long as a test needs. */
function heldLlm() {
  let answer: (text: string) => void = () => {};
  const reply = new Promise<string>((resolve) => {
    answer = resolve;
  });

  const client: LlmClient = {
    generate: ({ signal }) =>
      Promise.race([
        reply,
        new Promise<string>((_, reject) => {
          signal.addEventListener("abort", () => reject(new Error("Aborted")));
        }),
      ]),
  };

  return { client, answer };
}

async function start(llm: LlmClient, openDatabase = () => openDb(file)): Promise<RunningServer> {
  const server = await startServer({
    port,
    openDatabase,
    llm,
    llmConfigured: true,
    images: noImages,
    logLevel: "silent",
  });
  running.push(server);

  return server;
}

async function postScene(): Promise<SceneDetail> {
  const response = await fetch(`http://127.0.0.1:${port}/api/scenes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sourceText: ROOFTOP_SCENE }),
  });
  expect(response.status).toBe(202);

  return (await response.json()) as SceneDetail;
}

async function readScene(id: string): Promise<SceneDetail> {
  const response = await fetch(`http://127.0.0.1:${port}/api/scenes/${id}`);
  return (await response.json()) as SceneDetail;
}

function writeOldDatabaseWithRunningBreakdown(): void {
  const db = new Database(file);
  db.exec(migrations[0]!);
  db.pragma("user_version = 1");
  db.exec(
    `INSERT INTO scenes (id, title, source_text, breakdown_status, created_at)
     VALUES ('s', 't', 'x', 'processing', '2026-01-01T00:00:00Z')`,
  );
  db.close();
}

describe("a second start while the port is taken", () => {
  it("leaves a running breakdown alone, and its answer is saved", async () => {
    const llm = heldLlm();
    await start(llm.client);
    const { scene } = await postScene();

    await expect(start(heldLlm().client)).rejects.toThrow(PortInUseError);
    expect((await readScene(scene.id)).scene.breakdownStatus).toBe("processing");

    llm.answer(toAnswer(validShots()));
    await vi.waitFor(async () => {
      const detail = await readScene(scene.id);
      expect(detail.scene.breakdownStatus).toBe("ready");
      expect(detail.shots).toHaveLength(validShots().length);
    });
  });

  it("does not migrate or otherwise touch the database file", async () => {
    writeOldDatabaseWithRunningBreakdown();
    const before = readFileSync(file);

    const other = createServer();
    await new Promise<void>((resolve) => other.listen(port, "127.0.0.1", resolve));

    try {
      await expect(start(heldLlm().client)).rejects.toThrow(`Port ${port} is already in use`);
    } finally {
      await new Promise((resolve) => other.close(resolve));
    }

    expect(readFileSync(file).equals(before)).toBe(true);
    expect(readdirSync(dir)).toEqual(["test.db"]);
  });
});

describe("a normal start", () => {
  it("fails a breakdown interrupted by a crash so that it can be retried", async () => {
    writeOldDatabaseWithRunningBreakdown();

    await start(heldLlm().client);

    const { scene } = await readScene("s");
    expect(scene.breakdownStatus).toBe("failed");
    expect(scene.breakdownError).toContain("перезапуск");
  });

  it("holds a request that arrives before recovery and does not reset its work", async () => {
    let early: Promise<SceneDetail> | undefined;

    await start(heldLlm().client, () => {
      early = postScene();
      return openDb(file);
    });

    const { scene } = await early!;
    expect((await readScene(scene.id)).scene.breakdownStatus).toBe("processing");
  });

  it("frees the port when the database cannot be opened", async () => {
    const broken = () => {
      throw new Error("Broken database");
    };
    await expect(start(heldLlm().client, broken)).rejects.toThrow("Broken database");

    await expect(start(heldLlm().client)).resolves.toBeDefined();
  });
});
