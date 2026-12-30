import { describe, expect, it } from "vitest";
import { parseNumber, stepNumber } from "../src/lib/number.ts";

describe("parseNumber", () => {
  it.each([
    ["5", 5],
    ["0,5", 0.5],
    ["0.5", 0.5],
    [" 2,50 ", 2.5],
    ["-1", -1],
  ])("reads %j", (text, value) => {
    expect(parseNumber(text)).toBe(value);
  });

  it.each(["", " ", "1,2,3", "1.2,3", "1e3", "0x10", "5 s", "1 000", ",5", "5,", "Infinity"])(
    "refuses %j",
    (text) => {
      expect(parseNumber(text)).toBeNaN();
    },
  );
});

it("steps without rounding errors, and leaves a wrong text alone", () => {
  expect(stepNumber("0,2", 0.1)).toBe("0,3");
  expect(stepNumber("3", -0.5)).toBe("2,5");
  expect(stepNumber("5 s", 1)).toBe("5 s");
});
