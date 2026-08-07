import { randomBytes, randomUUID } from "node:crypto";

export interface IdGenerator {
  /** A general-purpose opaque identifier (approval request IDs, incident IDs, audit event IDs, ...). */
  uuid(): string;
  correlationId(): string;
  /** A CSPRNG-generated single-use Approval Grant token. Not a UUID — higher entropy, hex-encoded. */
  grantToken(): string;
}

export class SystemIdGenerator implements IdGenerator {
  uuid(): string {
    return randomUUID();
  }

  correlationId(): string {
    return randomUUID();
  }

  grantToken(): string {
    return randomBytes(32).toString("hex");
  }
}
