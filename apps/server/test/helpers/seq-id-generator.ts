import type { IdGenerator } from "sentinel-core";

/** Deterministic IDs ('uuid-1', 'corr-1', ...) so audit-trace assertions can be exact sequences. */
export class SeqIdGenerator implements IdGenerator {
  private readonly counters = new Map<string, number>();

  private next(prefix: string): string {
    const count = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, count);
    return `${prefix}-${count}`;
  }

  uuid(): string {
    return this.next("uuid");
  }

  correlationId(): string {
    return this.next("corr");
  }

  grantToken(): string {
    return this.next("grant");
  }

  sessionId(): string {
    return this.next("session");
  }
}
