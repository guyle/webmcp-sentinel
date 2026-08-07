import type { Clock, IdGenerator, AuditEvent } from "sentinel-core";
import { AuditEventSchema } from "sentinel-core";
import type { Db } from "../db/client.js";
import { auditEvents } from "../db/schema.js";

export type AuditEventInput = Omit<AuditEvent, "id" | "occurredAt">;

export interface AuditLogger {
  /** Stamps id (IdGenerator) and occurredAt (Clock) and appends the row -- the only way anything should write to audit_events. */
  record(event: AuditEventInput): void;
}

export function createAuditLogger(db: Db, clock: Clock, ids: IdGenerator): AuditLogger {
  return {
    record(event: AuditEventInput): void {
      const row = AuditEventSchema.parse({
        ...event,
        id: ids.uuid(),
        occurredAt: clock.now(),
      });

      db.insert(auditEvents).values(row).run();
    },
  };
}
