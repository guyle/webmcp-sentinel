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

/**
 * The learning layer is the app's front door for a first-time visitor, so a
 * broken link or a missing scenario there is a real defect rather than
 * cosmetic. Asserts all eight scenarios are present and that the in-context
 * explainers actually disclose their content.
 */
test("the demos page explains every scenario and links into the app", async ({ page }) => {
  await loginAsReleaseManager(page);
  await page.getByRole("link", { name: "What is this?" }).click();
  await page.waitForURL(/\/demos/);

  await expect(page.getByRole("heading", { name: "What this demo shows" })).toBeVisible();
  await expect(page.locator(".demo-card")).toHaveCount(8);
  // Structural, not text matching: every scenario must carry both a risk and
  // the control that answers it, and those use the same provenance colouring
  // as the rest of the app (amber = hazard, blue = server-enforced).
  await expect(page.locator(".demo-grid .provenance-unverified")).toHaveCount(8);
  await expect(page.locator(".demo-grid .provenance-trusted")).toHaveCount(8);

  // Every scenario offers a way into the app, and those routes must exist.
  const hrefs = await page.locator(".demo-cta").evaluateAll((links) =>
    links.map((link) => (link as HTMLAnchorElement).getAttribute("href")),
  );
  expect(hrefs.length).toBe(8);
  for (const href of new Set(hrefs)) {
    await page.goto(href ?? "/");
    await expect(page.locator("h1")).toBeVisible();
  }
});

test("in-context explainers disclose the mechanism on demand", async ({ page }) => {
  await loginAsReleaseManager(page);
  await page.goto("/incidents");

  const body = page.locator(".explainer-body").first();
  await expect(body).toBeHidden();
  await page.getByText("Why is this content fenced off?").click();
  await expect(body).toContainText("no authorization decision anywhere in the server reads free text");
});
