import type { Page } from "@playwright/test";

/** release-manager@sentinel.demo -- has deployment:retry, incident:create, staging:rollback (apps/server/src/seed/seed-data.ts). */
export async function loginAsReleaseManager(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill("release-manager@sentinel.demo");
  await page.getByLabel("Password").fill("sentinel-demo-2026");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/");
}
