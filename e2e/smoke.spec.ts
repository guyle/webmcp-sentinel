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

/**
 * Regression: /api/auth/logout answers 204 with no body, and the API client
 * used to call response.json() unconditionally. The resulting SyntaxError
 * aborted the handler before it could clear local state or navigate, leaving
 * the client believing it was signed in against a session the server had
 * already destroyed. Asserting the session is genuinely gone -- not merely
 * that the URL changed -- is what makes this a real regression test.
 */
test("logging out returns to the login page and ends the session", async ({ page }) => {
  await loginAsReleaseManager(page);
  await page.getByRole("button", { name: "Log out" }).click();

  await page.waitForURL(/\/login/);
  await expect(page.getByRole("button", { name: /Riley Release-Manager/ })).toBeVisible();

  const meStatus = await page.evaluate(async () => {
    const response = await fetch("/api/auth/me", { credentials: "include" });
    return response.status;
  });
  expect(meStatus).toBe(401);

  // A protected route must not be reachable by navigating straight to it.
  await page.goto("/deployments");
  await page.waitForURL(/\/login/);
});
