const REDACTED_MARKER = "[REDACTED]";

/** Lowercased field-name denylist. Matching is case-insensitive. */
export const DEFAULT_REDACTED_FIELD_NAMES: ReadonlySet<string> = new Set([
  "password",
  "passwordhash",
  "sessiontoken",
  "session",
  "cookie",
  "secret",
  "token",
  "apikey",
  "authorization",
]);

/**
 * Recursively replaces denylisted object keys with a fixed marker. Applied to
 * audit-event storage and API/tool responses -- never expose cookies,
 * credentials, API keys, or raw authorization data.
 */
export function redact(value: unknown, denylist: ReadonlySet<string> = DEFAULT_REDACTED_FIELD_NAMES): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, denylist));
  }

  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
      result[key] = denylist.has(key.toLowerCase()) ? REDACTED_MARKER : redact(entryValue, denylist);
    }
    return result;
  }

  return value;
}
