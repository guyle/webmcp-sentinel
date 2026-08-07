import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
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
    },
  ],
});
