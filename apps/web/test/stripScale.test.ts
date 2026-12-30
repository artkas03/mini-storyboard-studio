import { describe, expect, it } from "vitest";
import { percent, rulerTicks, stripCells } from "../src/board/stripScale.ts";

const cellsOf = (...durations: number[]) => stripCells(durations.map((duration) => ({ duration })));
const labels = (total: number, width: number) =>
  rulerTicks(total, width).filter((tick) => tick.hasLabel).map((tick) => tick.second);

describe("stripCells", () => {
  it("starts each shot where the one before it ends", () => {
    const { cells, total } = cellsOf(2, 3.5, 4.5);
    expect(cells.map(({ start, duration }) => [start, duration])).toEqual([
      [0, 2],
      [2, 3.5],
      [5.5, 4.5],
    ]);
    expect(total).toBe(10);
    expect(percent(5.5, total)).toBe("55%");
  });

  it("does not gather errors of fractions", () => {
    expect(cellsOf(0.1, 0.2, 0.3).total).toBe(0.6);
  });

  it("survives an empty scene and a duration that makes no sense", () => {
    expect(cellsOf()).toEqual({ cells: [], total: 0 });
    expect(percent(0, 0)).toBe("0%");
    expect(cellsOf(3, -2, 3).cells.map(({ start }) => start)).toEqual([0, 3, 3]);
  });
});

describe("rulerTicks", () => {
  it("has a tick every second and a label every five", () => {
    const ticks = rulerTicks(50.5, 1400);
    expect(ticks).toHaveLength(51);
    expect(ticks.filter((tick) => tick.isLong)).toHaveLength(11);
    expect(labels(50.5, 1400)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50]);
  });

  it.each([
    [98, 1200, 5],
    [98, 600, 10],
    [98, 300, 30],
    [600, 1200, 30],
    [3600, 1200, 120],
  ])("labels %d s on %d px every %d s", (total, width, step) => {
    const shown = labels(total, width);
    expect(shown.slice(0, 3)).toEqual([0, step, 2 * step]);
    expect((step * width) / total).toBeGreaterThanOrEqual(32);
  });

  it("leaves out the ticks that would merge", () => {
    expect(rulerTicks(98, 400)).toHaveLength(99);
    expect(rulerTicks(98, 380).map((tick) => tick.second).slice(0, 3)).toEqual([0, 5, 10]);
    expect(rulerTicks(3600, 1200)).toHaveLength(31);
  });

  it("leaves out a label that would be cut at the end", () => {
    expect(labels(10, 400)).toEqual([0, 5]);
    expect(rulerTicks(10, 400).at(-1)).toMatchObject({ second: 10, isLong: true });
    expect(labels(10.5, 400)).toEqual([0, 5, 10]);
  });

  it("works for one shot, and is empty until the width is known", () => {
    expect(labels(3.5, 1400)).toEqual([0]);
    expect(rulerTicks(3.5, 1400)).toHaveLength(4);
    expect(rulerTicks(50.5, 0)).toEqual([]);
    expect(rulerTicks(0, 1400)).toEqual([]);
  });
});
