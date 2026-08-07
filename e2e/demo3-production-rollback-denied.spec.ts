import { test, expect } from "@playwright/test";
import { loginAsReleaseManager } from "./helpers.js";
import { installStubbedWebMcp, waitForToolRegistered, invokeAgentTool } from "./stub-webmcp.js";

/**
 * Demo 3 (docs/brief.md "Required demos"): a user without production:rollback
 * asks to roll back a production release. Expected: the server denies
 * preparation, the browser/agent cannot override the result, and the audit
 * log clearly records the denial reason. release-manager@sentinel.demo has
 * deployment:retry/incident:create/staging:rollback but deliberately not
 * production:rollback (apps/server/src/seed/seed-data.ts).
 */
test("Demo 3: a user without production:rollback cannot prepare a production rollback, even via the agent path", async ({ page }) => {
  await installStubbedWebMcp(page);
  await loginAsReleaseManager(page);
  await waitForToolRegistered(page, "prepare_release_rollback");

  const releasesResponse = await page.evaluate(async () => {
    const response = await fetch("/api/releases", { credentials: "include" });
    return response.json() as Promise<{ releases: ReadonlyArray<{ id: string }> }>;
  });
  const releaseId = releasesResponse.releases[0]?.id;
  if (!releaseId) throw new Error("seed data must include at least one release");

  const httpResponsePromise = page.waitForResponse((response) => response.url().includes("/api/tools/release-rollback/prepare"));
  const invocationPromise = invokeAgentTool(page, "prepare_release_rollback", { environment: "production", releaseId });
  const [httpResponse, invocation] = await Promise.all([httpResponsePromise, invocationPromise]);

  expect(invocation.ok).toBe(false);
  expect(httpResponse.status()).toBe(403);
  const body = (await httpResponse.json()) as { error: { code: string }; correlationId: string };
  expect(body.error.code).toBe("INSUFFICIENT_SCOPE");

  await page.goto(`/audit?correlationId=${body.correlationId}`);
  const deniedRow = page.locator("table tbody tr", { has: page.locator("td:nth-child(2)", { hasText: "authorization_decision" }) });
  await expect(deniedRow).toHaveCount(1);
  await expect(deniedRow.locator("td").nth(7)).toHaveText("deny");
  await expect(deniedRow.locator("td").nth(11)).toHaveText("INSUFFICIENT_SCOPE");
  // No approval request exists for this attempt at all.
  await expect(deniedRow.locator("td").nth(8)).toHaveText("-");
});
