import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.js";

export type Db = BetterSQLite3Database<typeof schema>;

const currentDir = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = join(currentDir, "..", "..", "drizzle");

export interface DbHandle {
  readonly db: Db;
  readonly close: () => void;
}

/**
 * A factory, not a singleton -- callers (main.ts, the test harness) each get
 * their own SQLite connection. `filename` may be a real path or ':memory:'.
 */
export function createDb(filename: string): DbHandle {
  const sqlite = new Database(filename);
  sqlite.pragma("foreign_keys = ON");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });

  return {
    db,
    close: () => {
      sqlite.close();
    },
  };
}
