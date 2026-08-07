import type { Clock } from "sentinel-core";

export class FakeClock implements Clock {
  private current: number;

  constructor(startAt = 1_700_000_000_000) {
    this.current = startAt;
  }

  now(): number {
    return this.current;
  }

  advance(ms: number): void {
    this.current += ms;
  }
}
