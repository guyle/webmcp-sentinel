import { describe, expect, it } from "vitest";
import { SENTINEL_CORE_VERSION } from "../src/index.js";

describe("sentinel-core", () => {
  it("exposes a version string", () => {
    expect(SENTINEL_CORE_VERSION).toBe("0.1.0");
  });
});
