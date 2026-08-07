import { loadSecurityPolicyConfig, SystemClock, SystemIdGenerator } from "sentinel-core";
import { createApp, type AppDeps } from "./app.js";
import { createDb } from "./db/client.js";
import { users } from "./db/schema.js";
import { seedDatabase } from "./seed/seed-data.js";

// Config is a value, read from the environment exactly once, here at the
// entry point -- see docs/implementation-plan.md §2.4. Nothing downstream of
// this file reads process.env.
const port = process.env["PORT"] ? Number(process.env["PORT"]) : 3000;
const databasePath = process.env["DATABASE_PATH"] ?? "sentinel.db";
const trustedOrigin = process.env["TRUSTED_ORIGIN"] ?? "http://localhost:5173";
const cookieSecure = process.env["NODE_ENV"] === "production";
const securityPolicy = loadSecurityPolicyConfig(process.env);

const { db } = createDb(databasePath);
const clock = new SystemClock();
const ids = new SystemIdGenerator();

const userCount = db.select().from(users).all().length;
if (userCount === 0) {
  seedDatabase(db, clock, ids);
  console.log("Seeded database with demo data.");
}

const deps: AppDeps = { db, clock, ids, trustedOrigin, cookieSecure, securityPolicy };
const app = createApp(deps);

app.listen(port, () => {
  console.log(`webmcp-sentinel server listening on port ${port}`);
});
