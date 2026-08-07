/**
 * Renders a prepare_* tool's impact preview as key/value pairs. Every value
 * goes through plain JSX text interpolation (React's automatic escaping),
 * same discipline as comment rendering -- these fields can include agent-
 * supplied free text (an incident title), and this is exactly where an
 * injection attempt would try to visually impersonate a server-verified
 * fact next to genuinely server-derived data (matrix row 20). Fields known
 * to originate from the requester's own input, not a database lookup, are
 * labeled as such rather than left looking equivalent to the rest.
 */
const AGENT_SUPPLIED_FIELDS = new Set(["title", "severity"]);

export function ImpactPreviewCard({ preview }: { preview: Record<string, unknown> }) {
  return (
    <dl>
      {Object.entries(preview).map(([key, value]) => (
        <div key={key}>
          <dt>
            {key}
            {AGENT_SUPPLIED_FIELDS.has(key) ? <span> (as submitted by requester -- not independently verified)</span> : null}
          </dt>
          <dd>{renderValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function renderValue(value: unknown): string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}
