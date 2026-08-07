/**
 * Deterministic JSON serialization: object keys sorted recursively at every
 * level, so two structurally-equal values with differently-ordered keys
 * produce identical output. Deliberately does NOT Unicode-normalize strings --
 * two byte-different strings are treated as different, which is the
 * conservative choice for a value that gets hashed and compared for exact
 * approval-grant binding.
 */
export function canonicalize(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value));
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }

  if (value !== null && typeof value === "object") {
    // Plain UTF-16 code-unit ordering, not localeCompare: sort order must be
    // deterministic regardless of the runtime's locale/ICU configuration.
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const sorted: Record<string, unknown> = {};
    for (const [key, entryValue] of entries) {
      sorted[key] = sortKeysDeep(entryValue);
    }
    return sorted;
  }

  return value;
}
