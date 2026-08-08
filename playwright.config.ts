import { defineConfig, devices } from "@playwright/test";

/**
 * The E2E suite runs on its own ports, deliberately not the dev-server ones.
 * Two problems this avoids, both of which produced *wrong results* rather
 * than obvious errors:
 *
 * 1. A running dev server on 3000/5173 would be adopted by
 *    `reuseExistingServer`, silently pointing the suite at the developer's
 *    own database (`sentinel.db`) instead of the isolated seed.
 * 2. Servers left alive by a previous run would be reused along with
 *    whatever state that run had already written -- deleting the database
 *    file doesn't help, since the running process still holds it open.
 *
 * With dedicated ports and `reuseExistingServer: false`, Playwright always
 * starts its own pair against a freshly reset database, and anything already
 * occupying those ports fails immediately and visibly.
 */
const API_PORT = 3100;
const WEB_PORT = 5273;
const BASE_URL = `http://localhost:${WEB_PORT}`;

export default defineConfig({
  testDir: "./e2e",
  // Every spec shares one server pair and one on-disk SQLite database (there
  // is no per-test DB isolation at this seam, unlike the Vitest harness --
  // see docs/implementation-plan.md §1.2) and several specs mutate the same
  // seeded deployments. Serial execution trades speed for determinism here;
  // fine for a fixed, narrow demo suite.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 2 : 0,
  reporter: "html",
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
  },
  webServer: [
    {
      command: "node e2e/reset-test-db.mjs && npm run dev -w apps/server",
      url: `http://localhost:${API_PORT}/health`,
      reuseExistingServer: false,
      env: {
        // Relative to apps/server, not the repo root -- `npm run dev -w
        // apps/server` runs with that as cwd. (reset-test-db.mjs runs from
        // the repo root and uses the apps/server-prefixed path.)
        DATABASE_PATH: "e2e-test.db",
        PORT: String(API_PORT),
        // Must match where the browser actually loads the app from, or every
        // write fails the same-origin CSRF check.
        TRUSTED_ORIGIN: BASE_URL,
      },
    },
    {
      command: "npm run dev -w apps/web",
      url: BASE_URL,
      reuseExistingServer: false,
      env: {
        DEV_SERVER_PORT: String(WEB_PORT),
        API_PROXY_TARGET: `http://localhost:${API_PORT}`,
      },
    },
  ],
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: /tier3-real-webmcp\.spec\.ts/,
    },
    {
      // Tier 3 (docs/implementation-plan.md §1.5): real Chrome, not the
      // bundled Chromium -- never part of the default `npm run test:e2e`
      // run or CI ("CI must not depend on real WebMCP"). Invoke explicitly:
      // `npm run test:e2e:tier3`. Requires a Chrome channel installed
      // locally; the spec itself skips (rather than fails) whenever real
      // WebMCP support isn't actually present.
      name: "real-chrome-tier3",
      use: { ...devices["Desktop Chrome"], channel: "chrome" },
      testMatch: /tier3-real-webmcp\.spec\.ts/,
    },
  ],
});
