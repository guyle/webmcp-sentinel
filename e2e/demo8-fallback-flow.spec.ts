import { test, expect } from "@playwright/test";
import { loginAsReleaseManager } from "./helpers.js";

/**
 * Demo 8 (docs/implementation-plan.md phase 8 row): the full fallback path --
 * a human operator driving the plain web UI with no WebMCP involved at all --
 * from a failed deployment through prepare, review, approve, execute, and
 * out to the audit trail. This is the same pipeline a WebMCP tool call would
 * enter (Phase 9), exercised here through the ordinary UI Phase 8 built.
 *
 * Targets the production failure (v1.3.0) specifically so it doesn't compete
 * with Demo 2, which owns the staging failure -- see playwright.config.ts on
 * why specs can't share a mutable seeded resource.
 */
test("Demo 8: retry a failed deployment through prepare -> review -> approve -> execute -> audit trace", async ({ page }) => {
  await loginAsReleaseManager(page);
  await page.getByRole("link", { name: "Deployments" }).click();
  await expect(page.getByRole("heading", { name: "Failed deployments" })).toBeVisible();

  const productionRow = page.locator("tr", { hasText: "production" }).filter({ hasText: "v1.3.0" });
  await productionRow.getByRole("button", { name: "Retry" }).click();

  await page.waitForURL(/\/approvals\//);
  await expect(page.getByRole("heading", { name: "Approval request" })).toBeVisible();
  await expect(page.getByText("deployment_retry")).toBeVisible();
  await expect(page.getByText("v1.3.0")).toBeVisible();

  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "Execute" })).toBeVisible();

  await page.getByRole("button", { name: "Execute now" }).click();
  await expect(page.getByText("Executed successfully.")).toBeVisible();
  await expect(page.getByText('"status": "succeeded"')).toBeVisible();

  await page.getByRole("link", { name: "View audit trace" }).click();
  await page.waitForURL(/\/audit\?correlationId=/);

  const eventTypeCells = page.locator("table tbody tr td:nth-child(2)");
  await expect(eventTypeCells.filter({ hasText: "approval_granted" })).toHaveCount(1);
  await expect(eventTypeCells.filter({ hasText: "approval_consumed" })).toHaveCount(1);
  await expect(eventTypeCells.filter({ hasText: "write_succeeded" })).toHaveCount(1);
});
