import { test, expect } from "@playwright/test";
import { loginAsReleaseManager } from "./helpers.js";
import { installStubbedWebMcp, waitForToolRegistered, invokeAgentTool } from "./stub-webmcp.js";

/**
 * Demo 2 (docs/brief.md "Required demos"): a browser agent asks to retry a
 * failed staging deployment. Agent calls prepare_deployment_retry, the
 * server returns a deterministic impact preview and pending approval
 * request, a human approves in the ordinary UI, the server validates and
 * consumes the grant, the retry executes exactly once, and the audit UI
 * shows the complete trace.
 */
test("Demo 2: agent proposes a staging retry, a human approves and executes it, audit shows the complete trace", async ({ page }) => {
  await installStubbedWebMcp(page);
  await loginAsReleaseManager(page);
  await waitForToolRegistered(page, "prepare_deployment_retry");

  const listInvocation = await invokeAgentTool(page, "list_failed_deployments", { environment: "staging" });
  expect(listInvocation.ok).toBe(true);
  const { deployments } = JSON.parse(listInvocation.result as string) as { deployments: ReadonlyArray<{ id: string }> };
  const deploymentId = deployments[0]?.id;
  if (!deploymentId) throw new Error("seed data must include a failed staging deployment");

  const prepareInvocation = await invokeAgentTool(page, "prepare_deployment_retry", { deploymentId });
  expect(prepareInvocation.ok).toBe(true);
  const prepared = JSON.parse(prepareInvocation.result as string) as { approvalRequestId: string };

  // A human takes over from here, in the ordinary UI Phase 8 built -- the
  // same review screen a UI-initiated request lands on.
  await page.goto(`/approvals/${prepared.approvalRequestId}`);
  await expect(page.getByRole("heading", { name: "Approval request" })).toBeVisible();
  await expect(page.getByText("deployment_retry")).toBeVisible();

  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "Execute" })).toBeVisible();
  await page.getByRole("button", { name: "Execute now" }).click();
  await expect(page.getByText("Executed successfully.")).toBeVisible();
  await expect(page.getByText('"status": "succeeded"')).toBeVisible();

  await page.getByRole("link", { name: "View audit trace" }).click();
  await page.waitForURL(/\/audit\?correlationId=/);
  const eventTypeCells = page.locator("table tbody tr td:nth-child(2)");
  await expect(eventTypeCells.filter({ hasText: "approval_request_created" })).toHaveCount(1);
  await expect(eventTypeCells.filter({ hasText: "approval_granted" })).toHaveCount(1);
  await expect(eventTypeCells.filter({ hasText: "approval_consumed" })).toHaveCount(1);
  await expect(eventTypeCells.filter({ hasText: "write_succeeded" })).toHaveCount(1);

  // The trace should show exactly the split this test actually drove: the
  // prepare step through WebMCP, everything from approval onward through the
  // ordinary UI -- proving the equivalence invariant (docs/implementation-plan.md
  // §1.4) end to end, not just trusting the adapter's own unit tests.
  const rows = page.locator("table tbody tr");
  const prepareRow = rows.filter({ has: page.locator("td:nth-child(2)", { hasText: "approval_request_created" }) });
  await expect(prepareRow.locator("td").nth(3)).toHaveText("webmcp");
  const approvedRow = rows.filter({ has: page.locator("td:nth-child(2)", { hasText: "approval_granted" }) });
  await expect(approvedRow.locator("td").nth(3)).toHaveText("ui");
});
