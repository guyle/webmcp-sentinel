import { test, expect } from "@playwright/test";
import { loginAsReleaseManager } from "./helpers.js";

test("home page renders", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "WebMCP Sentinel" })).toBeVisible();
});

/**
 * docs/implementation-plan.md Phase 9 exit criteria: "app behaves
 * identically with modelContext absent." Playwright's stock Chromium has no
 * WebMCP support (real support needs a special origin-trial/testing flag),
 * so this is exactly that condition -- the dashboard renders normally, and
 * the Agent Console (which only renders once document.modelContext.getTools()
 * resolves) never appears.
 */
test("Agent Console does not render when WebMCP is unsupported", async ({ page }) => {
  const hasModelContext = await page.evaluate(() => "modelContext" in document);
  expect(hasModelContext).toBe(false);

  await loginAsReleaseManager(page);
  await expect(page.getByRole("heading", { name: "Release status" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Agent Console (dev tool)" })).toHaveCount(0);
});
