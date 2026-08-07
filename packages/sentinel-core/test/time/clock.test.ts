import { describe, expect, it } from "vitest";
import { SystemClock } from "../../src/time/clock.js";

describe("SystemClock", () => {
  it("returns a plausible current epoch-millisecond timestamp", () => {
    const before = Date.now();
    const observed = new SystemClock().now();
    const after = Date.now();

    expect(observed).toBeGreaterThanOrEqual(before);
    expect(observed).toBeLessThanOrEqual(after);
  });
});
