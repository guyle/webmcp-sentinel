import { createDb, type DbHandle } from "../../src/db/client.js";
import { seedDatabase, type SeedResult } from "../../src/seed/seed-data.js";
import { FakeClock } from "./fake-clock.js";
import { SeqIdGenerator } from "./seq-id-generator.js";

export interface SeedTestContext {
  readonly handle: DbHandle;
  readonly clock: FakeClock;
  readonly ids: SeqIdGenerator;
  readonly seed: SeedResult;
}

export function createSeededTestDb(): SeedTestContext {
  const handle = createDb(":memory:");
  const clock = new FakeClock();
  const ids = new SeqIdGenerator();
  const seed = seedDatabase(handle.db, clock, ids);

  return { handle, clock, ids, seed };
}
