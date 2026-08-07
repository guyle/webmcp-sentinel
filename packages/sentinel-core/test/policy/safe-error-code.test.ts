import { describe, expect, it } from "vitest";
import { SAFE_ERROR_CODES, SAFE_ERROR_MESSAGES } from "../../src/policy/safe-error-code.js";

describe("SAFE_ERROR_MESSAGES", () => {
  it("has a non-empty message for every safe error code", () => {
    for (const code of SAFE_ERROR_CODES) {
      expect(SAFE_ERROR_MESSAGES[code].length).toBeGreaterThan(0);
    }
  });
});
