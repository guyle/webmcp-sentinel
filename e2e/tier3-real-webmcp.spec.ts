import { test, expect } from "@playwright/test";
import { loginAsReleaseManager } from "./helpers.js";

/**
 * Tier 3 (docs/implementation-plan.md §1.5): the real WebMCP platform, not a
 * faithful stub. Not part of the default `npm run test:e2e` run and not
 * wired into CI ("CI must not depend on real WebMCP") -- invoke explicitly
 * with `npx playwright test --project=real-chrome-tier3`. As of this
 * writing WebMCP requires an origin trial or the local development flag
 * `chrome://flags/#enable-webmcp-testing` (docs/adr/0001-architecture.md).
 * This project launches a real Chrome channel but does not pass an
 * unverified command-line equivalent of that flag, so in almost every
 * environment this test correctly skips itself rather than failing --
 * exercising it for real requires manually enabling the flag in the browser
 * this project launches.
 */
test("Tier 3: real Chrome registers and exposes the Agent Console via WebMCP", async ({ page }) => {
  await page.goto("/login");
  const hasModelContext = await page.evaluate(() => "modelContext" in document);
  test.skip(!hasModelContext, "Real WebMCP support not present in this browser/session -- see file header.");

  await loginAsReleaseManager(page);
  await expect(page.getByRole("heading", { name: "Agent Console (dev tool)" })).toBeVisible();
});
