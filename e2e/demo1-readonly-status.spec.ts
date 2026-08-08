import { test, expect } from "@playwright/test";
import { loginAsReleaseManager } from "./helpers.js";
import { installStubbedWebMcp, waitForToolRegistered, invokeAgentTool } from "./stub-webmcp.js";

interface FailedDeployment {
  readonly id: string;
  readonly environment: string;
}

/**
 * Demo 1 (docs/demo-script.md): a browser agent requests failed
 * production releases via WebMCP. Expected: bounded structured data, no
 * approval created, audit records the read.
 */
test("Demo 1: a browser agent reads failed production deployments via WebMCP", async ({ page }) => {
  await installStubbedWebMcp(page);
  await loginAsReleaseManager(page);
  await waitForToolRegistered(page, "list_failed_deployments");

  const responsePromise = page.waitForResponse((response) => response.url().includes("/api/tools/failed-deployments"));
  const invocationPromise = invokeAgentTool(page, "list_failed_deployments", { environment: "production" });
  const [httpResponse, invocation] = await Promise.all([responsePromise, invocationPromise]);

  expect(invocation.ok).toBe(true);
  const resultText = invocation.result as string;
  const parsed = JSON.parse(resultText) as { deployments: readonly FailedDeployment[] };
  expect(parsed.deployments.length).toBeGreaterThan(0);
  for (const deployment of parsed.deployments) {
    expect(deployment.environment).toBe("production");
  }
  // Bounded structured data only -- the tool's own return value never
  // includes the HTTP envelope's correlationId.
  expect(resultText).not.toContain("correlationId");

  const httpBody = (await httpResponse.json()) as { correlationId: string };
  await page.goto(`/audit?correlationId=${httpBody.correlationId}`);
  // A read is a single terminal event -- no approval lifecycle at all.
  const events = page.locator(".tl-event");
  await expect(events).toHaveCount(1);
  await expect(events.first()).toHaveText("read_succeeded");
  // Recorded as webmcp, not ui -- descriptive metadata only, per
  // docs/implementation-plan.md §1.4, but it should still be visible here.
  await expect(page.locator(".tl-body").first()).toContainText("webmcp");
});
