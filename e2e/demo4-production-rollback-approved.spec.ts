import { test, expect } from "@playwright/test";
import { loginAsProductionApprover } from "./helpers.js";
import { installStubbedWebMcp, waitForToolRegistered, invokeAgentTool } from "./stub-webmcp.js";

/**
 * Demo 4 (docs/brief.md "Required demos"): an authorized user requests a
 * production rollback. Expected: a detailed server-derived impact preview,
 * a typed reason (write_high, per packages/sentinel-core/src/domain/risk.ts),
 * explicit approval, exactly-once execution with a valid grant, and every
 * stage recorded in the audit log. approver@sentinel.demo has
 * production:rollback (apps/server/src/seed/seed-data.ts).
 */
test("Demo 4: an authorized user approves and executes a production rollback with a typed reason", async ({ page }) => {
  await installStubbedWebMcp(page);
  await loginAsProductionApprover(page);
  await waitForToolRegistered(page, "prepare_release_rollback");

  const releasesResponse = await page.evaluate(async () => {
    const response = await fetch("/api/releases", { credentials: "include" });
    return response.json() as Promise<{ releases: ReadonlyArray<{ id: string; createdAt: number }> }>;
  });
  // The oldest seeded release (v1.0.0) previously succeeded on production and
  // is not the currently active release there -- the eligible rollback
  // target guaranteed by apps/server/src/seed/seed-data.ts's fixed timeline.
  const oldestRelease = [...releasesResponse.releases].sort((a, b) => a.createdAt - b.createdAt)[0];
  if (!oldestRelease) throw new Error("seed data must include at least one release");

  const prepareInvocation = await invokeAgentTool(page, "prepare_release_rollback", {
    environment: "production",
    releaseId: oldestRelease.id,
  });
  expect(prepareInvocation.ok).toBe(true);
  const prepared = JSON.parse(prepareInvocation.result as string) as { approvalRequestId: string; impactPreview: unknown };
  expect(prepared.impactPreview).toBeTruthy();

  await page.goto(`/approvals/${prepared.approvalRequestId}`);
  await expect(page.getByRole("heading", { name: "Approval request" })).toBeVisible();
  await expect(page.getByText("write_high")).toBeVisible();

  const reasonInput = page.getByLabel("Reason (required for high-risk actions)");
  await expect(reasonInput).toBeVisible();

  // Attempting to approve without a reason is rejected server-side, not just
  // hidden client-side -- the input has `required`, so submit via the
  // underlying request directly to prove the server enforces it too.
  const missingReasonResponse = await page.evaluate(async (id) => {
    const response = await fetch(`/api/approval-requests/${id}/approve`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    return { status: response.status, body: (await response.json()) as { error: { code: string } } };
  }, prepared.approvalRequestId);
  expect(missingReasonResponse.status).toBe(400);
  expect(missingReasonResponse.body.error.code).toBe("APPROVAL_REASON_REQUIRED");

  await reasonInput.fill("Rolling back due to a critical health-check regression.");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "Execute" })).toBeVisible();

  await page.getByRole("button", { name: "Execute now" }).click();
  await expect(page.getByText("Executed successfully.")).toBeVisible();

  await page.getByRole("link", { name: "View audit trace" }).click();
  await page.waitForURL(/\/audit\?correlationId=/);
  const eventTypeCells = page.locator("table tbody tr td:nth-child(2)");
  await expect(eventTypeCells.filter({ hasText: "approval_granted" })).toHaveCount(1);
  await expect(eventTypeCells.filter({ hasText: "approval_consumed" })).toHaveCount(1);
  await expect(eventTypeCells.filter({ hasText: "write_succeeded" })).toHaveCount(1);
});
