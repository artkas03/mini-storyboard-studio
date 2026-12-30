// @vitest-environment jsdom
import type { SceneList } from "@storyboard/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupByDay } from "../src/shell/sceneDays.ts";
import { applyEvent } from "../src/store/events.ts";
import { createQueryClient } from "../src/store/queries.ts";
import {
  appendPage,
  applyChange,
  loadNextPage,
  sceneListQuery,
} from "../src/store/sceneList.ts";
import { deferred, fakeServer, json, sceneDetail, sceneItem, sceneList, stubBrowser } from "./fakes.ts";

const FIRST = "GET /api/scenes?archived=false";
const next = (cursor: string) => `${FIRST}&cursor=${encodeURIComponent(cursor)}`;
const at = (id: string, createdAt: string) => sceneItem(id, { createdAt });
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z`;
const ids = (list: SceneList | undefined) => list?.scenes.map(({ id }) => id);

const progress = { approved: 0, total: 1 };
const put = (id: string, createdAt: string, archivedAt: string | null = null) => ({
  type: "put" as const,
  scene: { ...sceneDetail("ready", { id }).scene, createdAt, archivedAt },
  progress,
  archivedCount: 7,
});

beforeEach(stubBrowser);
afterEach(() => vi.unstubAllGlobals());

describe("changes of the list", () => {
  const partly = sceneList([at("c", day(20)), at("b", day(10))], { nextCursor: "b" });

  it("inserts a scene in order, but only into the part that is loaded", () => {
    expect(ids(applyChange(partly, put("x", day(15)), false))).toEqual(["c", "x", "b"]);
    expect(ids(applyChange(partly, put("x", day(5)), false))).toEqual(["c", "b"]);

    const whole = { ...partly, nextCursor: null };
    expect(ids(applyChange(whole, put("x", day(5)), false))).toEqual(["c", "b", "x"]);
  });

  it("orders scenes of the same moment by id, newest first", () => {
    expect(ids(applyChange(partly, put("d", day(20)), false))).toEqual(["d", "c", "b"]);
    expect(ids(applyChange(partly, put("a", day(20)), false))).toEqual(["c", "a", "b"]);
  });

  it("moves a scene between the lists when it is archived", () => {
    const archived = put("c", day(20), day(21));
    expect(applyChange(partly, archived, false)).toMatchObject({ archivedCount: 7 });
    expect(ids(applyChange(partly, archived, false))).toEqual(["b"]);
    expect(ids(applyChange(sceneList([]), archived, true))).toEqual(["c"]);
  });

  it("merges a page by id when an event brought one of its scenes before", () => {
    const page = sceneList([at("b", day(10)), at("a", day(5))], { nextCursor: "a" });
    expect(appendPage(partly, page)).toMatchObject({ nextCursor: "a" });
    expect(ids(appendPage(partly, page))).toEqual(["c", "b", "a"]);
  });
});

describe("reading the list", () => {
  const { queryKey } = sceneListQuery(false);
  const pageOne = () => json(sceneList([at("c", day(20))], { nextCursor: "20:c" }));
  const pageTwo = () => json(sceneList([at("b", day(10))], { nextCursor: "10:b" }));

  it("sends the cursor back as it is, and reads as far as before after a reconnect", async () => {
    const server = fakeServer({ [FIRST]: [pageOne], [next("20:c")]: [pageTwo] });
    const client = createQueryClient();
    await client.fetchQuery(sceneListQuery(false));
    await loadNextPage(client, false);
    expect(ids(client.getQueryData(queryKey))).toEqual(["c", "b"]);

    await client.fetchQuery({ ...sceneListQuery(false), staleTime: 0 });
    expect(ids(client.getQueryData(queryKey))).toEqual(["c", "b"]);
    expect(server.calls.map(({ route }) => route)).toEqual([
      FIRST,
      next("20:c"),
      FIRST,
      next("20:c"),
    ]);
  });

  it("keeps a change that came while the list was being read", async () => {
    const answer = deferred<Response>();
    fakeServer({ [FIRST]: [() => answer.promise] });
    const client = createQueryClient();
    const reading = client.fetchQuery(sceneListQuery(false));

    const { type: _, ...created } = put("d", day(25));
    applyEvent(client, { type: "scene.updated", data: { sceneId: "d", ...created } });
    applyEvent(client, { type: "scene.deleted", data: { sceneId: "c", archivedCount: 3 } });
    answer.resolve(json(sceneList([at("c", day(20)), at("b", day(10))])));

    expect(ids(await reading)).toEqual(["d", "b"]);
    expect(client.getQueryData(queryKey)?.archivedCount).toBe(3);
  });
});

describe("days", () => {
  const local = (...parts: [number, number, number, number, number]) =>
    new Date(...parts).toISOString();
  const today = new Date(2026, 11, 29).getTime();

  it("groups by the local day, also right around midnight", () => {
    const days = groupByDay(
      [
        at("e", local(2026, 11, 29, 0, 0)),
        at("d", local(2026, 11, 28, 23, 59)),
        at("c", local(2026, 11, 28, 0, 1)),
        at("b", local(2026, 11, 27, 12, 0)),
        at("a", local(2025, 11, 29, 12, 0)),
      ],
      today,
      false,
    );

    expect(days.map(({ label, scenes }) => [label, scenes.length])).toEqual([
      ["Сьогодні, 29 грудня", 1],
      ["Вчора, 28 грудня", 2],
      ["27 грудня", 1],
      ["29 грудня 2025", 1],
    ]);
  });

  it("knows that only the oldest loaded day may be incomplete", () => {
    const scenes = [at("b", local(2026, 11, 29, 9, 0)), at("a", local(2026, 11, 28, 9, 0))];
    expect(groupByDay(scenes, today, true).map((d) => d.isComplete)).toEqual([true, false]);
    expect(groupByDay(scenes, today, false).map((d) => d.isComplete)).toEqual([true, true]);
  });
});
