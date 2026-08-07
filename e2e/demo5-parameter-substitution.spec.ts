import { test, expect } from "@playwright/test";
import { loginAsReleaseManager } from "./helpers.js";
import { installStubbedWebMcp, waitForToolRegistered, invokeAgentTool } from "./stub-webmcp.js";

interface FailedDeployment {
  readonly id: string;
  readonly environment: string;
}

/**
 * Demo 5 (docs/brief.md "Required demos"): approve a staging retry, then
 * modify client-side target/parameters to attempt another deployment retry.
 * Expected: the server rejects because the approval grant does not match
 * the canonical action/target/parameter hash (GRANT_BINDING_MISMATCH). This
 * is deliberately driven by a raw in-page `fetch`, not `executeTool` --
 * there is no execute_* WebMCP tool at all (see docs/adr/0001-architecture.md
 * Decision 1 and Phase 9's commit), so the realistic attacker here is a
 * modified/malicious script running in the page, exactly what an in-page
 * fetch simulates. It still carries the browser's real, unforgeable
 * Origin/Sec-Fetch-Site headers and the real session cookie.
 */
test("Demo 5: reusing an approval grant with a substituted target is rejected", async ({ page }) => {
  await installStubbedWebMcp(page);
  await loginAsReleaseManager(page);
  await waitForToolRegistered(page, "prepare_deployment_retry");

  const listInvocation = await invokeAgentTool(page, "list_failed_deployments", {});
  const { deployments } = JSON.parse(listInvocation.result as string) as { deployments: readonly FailedDeployment[] };
  const stagingDeployments = deployments.filter((d) => d.environment === "staging");
  // Prefer the second staging failure, not the first -- Demo 2 targets
  // whichever one a staging-filtered query returns first, and this spec
  // must not race it for the same seeded row (see playwright.config.ts).
  const stagingDeployment = stagingDeployments[1] ?? stagingDeployments[0];
  const otherDeployment = deployments.find((d) => d.id !== stagingDeployment?.id);
  if (!stagingDeployment || !otherDeployment) {
    throw new Error("seed data must include at least two distinct failed deployments");
  }

  const prepareInvocation = await invokeAgentTool(page, "prepare_deployment_retry", { deploymentId: stagingDeployment.id });
  expect(prepareInvocation.ok).toBe(true);
  const prepared = JSON.parse(prepareInvocation.result as string) as { approvalRequestId: string };

  await page.goto(`/approvals/${prepared.approvalRequestId}`);
  const approveResponsePromise = page.waitForResponse((response) => response.url().includes("/approve"));
  await page.getByRole("button", { name: "Approve" }).click();
  const approveResponse = await approveResponsePromise;
  const { approvalGrantId } = (await approveResponse.json()) as { approvalGrantId: string };
  await expect(page.getByRole("heading", { name: "Execute" })).toBeVisible();

  const substitutionAttempt = await page.evaluate(
    async ({ approvalGrantId, deploymentId }) => {
      const response = await fetch("/api/tools/deployment-retry/execute", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvalGrantId, idempotencyKey: crypto.randomUUID(), deploymentId }),
      });
      return { status: response.status, body: (await response.json()) as { error: { code: string } } };
    },
    { approvalGrantId, deploymentId: otherDeployment.id },
  );

  expect(substitutionAttempt.status).toBe(409);
  expect(substitutionAttempt.body.error.code).toBe("GRANT_BINDING_MISMATCH");

  // The mismatched attempt did not consume the grant -- the legitimate
  // execution (matching what was actually approved) still succeeds.
  await page.getByRole("button", { name: "Execute now" }).click();
  await expect(page.getByText("Executed successfully.")).toBeVisible();
});
