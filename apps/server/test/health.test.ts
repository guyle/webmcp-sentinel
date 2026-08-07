import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestHarness } from "./helpers/harness.js";

describe("GET /health", () => {
  let harness: TestHarness | undefined;

  afterEach(() => {
    harness?.close();
  });

  it("returns ok without requiring a session", async () => {
    harness = createTestApp();
    const response = await request(harness.app).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });
});
