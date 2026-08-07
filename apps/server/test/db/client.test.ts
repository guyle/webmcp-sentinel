import { describe, expect, it, afterEach } from "vitest";
import { createDb, type DbHandle } from "../../src/db/client.js";
import { sessions, users } from "../../src/db/schema.js";

describe("createDb", () => {
  let handle: DbHandle | undefined;

  afterEach(() => {
    handle?.close();
  });

  it("migrates a fresh :memory: database and allows inserting a row", () => {
    handle = createDb(":memory:");

    handle.db
      .insert(users)
      .values({
        id: "user-1",
        email: "dev@sentinel.demo",
        passwordHash: "hash",
        name: "Dev",
        scopes: ["release:read"],
        createdAt: 1_700_000_000_000,
      })
      .run();

    const rows = handle.db.select().from(users).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.scopes).toEqual(["release:read"]);
  });

  it("enforces foreign keys (rejects a session referencing a nonexistent user)", () => {
    handle = createDb(":memory:");

    expect(() =>
      handle?.db
        .insert(sessions)
        .values({
          id: "session-1",
          userId: "does-not-exist",
          createdAt: 1_700_000_000_000,
          expiresAt: 1_700_000_100_000,
        })
        .run(),
    ).toThrow();
  });

  it("returns two independent connections for two calls", () => {
    const a = createDb(":memory:");
    const b = createDb(":memory:");

    a.db
      .insert(users)
      .values({
        id: "user-1",
        email: "a@sentinel.demo",
        passwordHash: "hash",
        name: "A",
        scopes: ["release:read"],
        createdAt: 1_700_000_000_000,
      })
      .run();

    expect(b.db.select().from(users).all()).toHaveLength(0);

    a.close();
    b.close();
  });
});
