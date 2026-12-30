import { describe, expect, it } from "vitest";
import { takeSchema } from "../src/index.ts";

describe("takeSchema.imageUrl", () => {
  const { imageUrl } = takeSchema.shape;

  it.each([
    ["https://picsum.photos/seed/1/360/640", true],
    [null, true],
    ["http://picsum.photos/seed/1/360/640", false],
    ["/images/1.jpg", false],
    ["javascript:alert(1)", false],
  ])("%s: %s", (url, valid) => expect(imageUrl.safeParse(url).success).toBe(valid));
});
