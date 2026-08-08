import { expect, type Page } from "@playwright/test";

/**
 * The login screen presents the seeded personas as one-click buttons rather
 * than a bare credential form (apps/web/src/pages/LoginPage.tsx), so signing
 * in is a persona choice here too.
 */
async function login(page: Page, personaName: string): Promise<void> {
  await page.goto("/login");
  await page.getByRole("button", { name: new RegExp(personaName) }).click();
  await page.waitForURL("/");
}

/** release:read, deployment:retry, incident:create, staging:rollback -- notably NOT production:rollback. */
export async function loginAsReleaseManager(page: Page): Promise<void> {
  await login(page, "Riley Release-Manager");
}

/** release:read, production:rollback only. */
export async function loginAsProductionApprover(page: Page): Promise<void> {
  await login(page, "Alex Approver");
}

/** The audit trace renders as a timeline; each event's type is a `.tl-event` node. */
export function auditEventTypes(page: Page) {
  return page.locator(".tl-event");
}

/** Asserts a given audit event type appears exactly `count` times in the rendered trace. */
export async function expectAuditEvent(page: Page, eventType: string, count = 1): Promise<void> {
  await expect(auditEventTypes(page).filter({ hasText: new RegExp(`^${eventType}$`) })).toHaveCount(count);
}
