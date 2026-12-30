import type { Queue, ValidationIssue } from "@storyboard/shared";
import { describe, expect, it } from "vitest";
import {
  pictureUrl,
  queuePlace,
  shotStatus,
  shownTake,
  splitAtLimit,
  takesInCard,
} from "../src/board/shotState.ts";
import { shotView, take } from "./fakes.ts";

const tooLong: ValidationIssue = {
  code: "line_too_long",
  message: "Репліка задовга",
  actual: 16,
  limit: 15,
};

describe("shotStatus", () => {
  const done = take("a", "done");

  it.each([
    ["idle", {}],
    ["queued", { takes: [take("a", "queued")] }],
    ["generating", { takes: [done, take("b", "generating")] }],
    ["ready", { takes: [done] }],
    ["approved", { takes: [done], approvedTakeId: "a" }],
    ["error", { takes: [done, take("b", "error")] }],
    ["fix", { issues: [tooLong], takes: [done] }],
  ])("is %s", (status, shot) => {
    expect(shotStatus(shotView(shot))).toBe(status);
  });

  it("starts over after an edit", () => {
    expect(shotStatus(shotView({ version: 2, takes: [done] }))).toBe("idle");
    expect(shotStatus(shotView({ version: 2, takes: [take("a", "error")] }))).toBe("idle");
  });
});

describe("shownTake", () => {
  const first = take("a", "done");
  const second = take("b", "done");

  it("prefers the picked take, then the approved one, then the newest", () => {
    const shot = shotView({ takes: [first, second] });
    expect(shownTake(shot, null)?.id).toBe("b");
    expect(shownTake(shot, { takeId: "a", newestId: "b", version: 1 })?.id).toBe("a");
    expect(shownTake({ ...shot, approvedTakeId: "a" }, null)?.id).toBe("a");
  });

  it("shows a new take instead of the one picked before it", () => {
    const shot = shotView({ takes: [first, second] });
    expect(shownTake(shot, { takeId: "a", newestId: "a", version: 1 })?.id).toBe("b");
  });
});

describe("takesInCard", () => {
  const takes = Array.from({ length: 12 }, (_, i) => take(`${i + 1}`, "done"));
  const ids = (count: number, approvedTakeId: string | null, shownId: string) =>
    takesInCard(shotView({ takes: takes.slice(0, count), approvedTakeId }), shownId).map(
      ({ id }) => Number(id),
    );

  it("keeps the approved and the shown take among the newest, in order", () => {
    expect(ids(5, null, "1")).toEqual([1, 2, 3, 4, 5]);
    expect(ids(6, null, "6")).toEqual([3, 4, 5, 6]);
    expect(ids(12, null, "12")).toEqual([9, 10, 11, 12]);
    expect(ids(12, "2", "2")).toEqual([2, 10, 11, 12]);
    expect(ids(12, "7", "3")).toEqual([3, 7, 11, 12]);
  });
});

it("takes a finished picture from our server, not from the generator", () => {
  expect(pictureUrl(take("a", "done"))).toBe("/api/takes/a/image");
  expect(pictureUrl(take("a", "done", { imageUrl: null }))).toBeNull();
  expect(pictureUrl(take("a", "generating"))).toBeNull();
});

it("counts the place in the queue among waiting takes of all scenes", () => {
  const item = (shotId: string, status: "queued" | "generating") => ({
    takeId: `take-${shotId}`,
    shotId,
    shotN: 1,
    sceneId: "scene",
    sceneTitle: "Scene",
    status,
    startedAt: null,
  });
  const queue: Queue = {
    items: [item("a", "generating"), item("b", "queued"), item("c", "queued")],
  };

  expect(queuePlace(queue, "c")).toBe(2);
  expect(queuePlace(queue, "a")).toBeUndefined();
  expect(queuePlace(undefined, "c")).toBeUndefined();
});

it("splits a line after the last word that fits", () => {
  expect(splitAtLimit("one two, three four", 2)).toEqual(["one two, ", "three four"]);
  expect(splitAtLimit("one two", 5)).toEqual(["one two", ""]);
});
