import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  // Every spec shares one dev server and one on-disk SQLite database (there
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
    baseURL: "http://localhost:5173",
    trace: "on-first-retry",
  },
  webServer: [
    {
      command: "node e2e/reset-test-db.mjs && npm run dev -w apps/server",
      url: "http://localhost:3000/health",
      reuseExistingServer: !process.env["CI"],
      // Relative to apps/server, not the repo root -- `npm run dev -w apps/server` runs with that as cwd.
      env: { DATABASE_PATH: "e2e-test.db" },
    },
    {
      command: "npm run dev -w apps/web",
      url: "http://localhost:5173",
      reuseExistingServer: !process.env["CI"],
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
      // `npx playwright test --project=real-chrome-tier3`. Requires a
      // Chrome channel installed locally; the spec itself skips (rather
      // than fails) whenever real WebMCP support isn't actually present.
      name: "real-chrome-tier3",
      use: { ...devices["Desktop Chrome"], channel: "chrome" },
      testMatch: /tier3-real-webmcp\.spec\.ts/,
    },
  ],
});
