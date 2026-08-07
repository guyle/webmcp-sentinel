import { existsSync, rmSync } from "node:fs";

// Playwright's webServer only (re)runs this when it actually spawns a fresh
// server process (not when reusing one already listening) -- so a fresh
// process always gets the deterministic seed dataset the specs below assume,
// while `reuseExistingServer` in local dev still works as expected.
const dbPath = "apps/server/e2e-test.db";

for (const suffix of ["", "-journal", "-wal", "-shm"]) {
  const path = `${dbPath}${suffix}`;
  if (existsSync(path)) rmSync(path);
}
