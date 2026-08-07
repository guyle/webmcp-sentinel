import type { Page } from "@playwright/test";

/** apps/server/src/seed/seed-data.ts's fixed demo password for every seeded user. */
const DEMO_PASSWORD = "sentinel-demo-2026";

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/");
}

/** release:read, deployment:retry, incident:create, staging:rollback -- notably NOT production:rollback. */
export async function loginAsReleaseManager(page: Page): Promise<void> {
  await login(page, "release-manager@sentinel.demo");
}

/** release:read, production:rollback only. */
export async function loginAsProductionApprover(page: Page): Promise<void> {
  await login(page, "approver@sentinel.demo");
}
