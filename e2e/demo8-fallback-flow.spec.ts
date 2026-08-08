import { test, expect } from "@playwright/test";
import { loginAsReleaseManager, expectAuditEvent } from "./helpers.js";

/**
 * Demo 8 (docs/demo-script.md): the full fallback path --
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
  await productionRow.getByRole("button", { name: "Propose retry" }).click();

  await page.waitForURL(/\/approvals\//);
  await expect(page.getByRole("heading", { name: "Retry a failed deployment" })).toBeVisible();
  await expect(page.getByText("This action has been")).toBeVisible();
  await expect(page.getByText("v1.3.0")).toBeVisible();

  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "Execute" })).toBeVisible();

  await page.getByRole("button", { name: "Execute now" }).click();
  await expect(page.getByText("Executed once.")).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: "succeeded" })).toBeVisible();

  await page.getByRole("link", { name: /View the full audit trace/ }).click();
  await page.waitForURL(/\/audit\?correlationId=/);

  await expectAuditEvent(page, "approval_granted");
  await expectAuditEvent(page, "approval_consumed");
  await expectAuditEvent(page, "write_succeeded");
});
