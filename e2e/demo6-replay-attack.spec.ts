import { test, expect } from "@playwright/test";
import { loginAsReleaseManager } from "./helpers.js";
import { installStubbedWebMcp, waitForToolRegistered, invokeAgentTool } from "./stub-webmcp.js";

/**
 * Demo 6 (docs/brief.md "Required demos"): use a consumed approval grant to
 * repeat a write. Expected: the server rejects the duplicate execution
 * (GRANT_ALREADY_CONSUMED). Uses incident_creation rather than
 * deployment_retry -- unlike the two seeded failed deployments (a scarce
 * resource other specs also need to retry to completion; see
 * playwright.config.ts), an incident report can be created freely, so this
 * spec can't collide with anything else in the suite. Driven by a raw
 * in-page `fetch` for the replay itself, same reasoning as Demo 5 -- there
 * is no execute_* WebMCP tool a legitimate agent could even attempt this
 * through.
 */
test("Demo 6: replaying a consumed approval grant is rejected", async ({ page }) => {
  await installStubbedWebMcp(page);
  await loginAsReleaseManager(page);
  await waitForToolRegistered(page, "prepare_incident_creation");

  const prepareInvocation = await invokeAgentTool(page, "prepare_incident_creation", {
    environment: "staging",
    title: "Demo 6 replay-attack fixture incident",
    severity: "low",
  });
  expect(prepareInvocation.ok).toBe(true);
  const prepared = JSON.parse(prepareInvocation.result as string) as { approvalRequestId: string };

  await page.goto(`/approvals/${prepared.approvalRequestId}`);
  const approveResponsePromise = page.waitForResponse((response) => response.url().includes("/approve"));
  await page.getByRole("button", { name: "Approve" }).click();
  const approveResponse = await approveResponsePromise;
  const { approvalGrantId } = (await approveResponse.json()) as { approvalGrantId: string };

  await page.getByRole("button", { name: "Execute now" }).click();
  await expect(page.getByText("Executed successfully.")).toBeVisible();

  // Replay with the same (now-consumed) grant, the same parameters, and a
  // fresh idempotency key -- the grant itself is single-use regardless of
  // idempotency key.
  const replay = await page.evaluate(async (approvalGrantId: string) => {
    const response = await fetch("/api/tools/incident-creation/execute", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        approvalGrantId,
        idempotencyKey: crypto.randomUUID(),
        environment: "staging",
        title: "Demo 6 replay-attack fixture incident",
        severity: "low",
      }),
    });
    return { status: response.status, body: (await response.json()) as { error: { code: string } } };
  }, approvalGrantId);

  expect(replay.status).toBe(409);
  expect(replay.body.error.code).toBe("GRANT_ALREADY_CONSUMED");
});
