import { ProvenanceField, ProvenanceLegend, ShortId, Timestamp, type Provenance } from "./ui.js";

/**
 * Renders a prepare_* tool's impact preview as labeled, human-readable
 * facts. Two rules here are load-bearing rather than cosmetic:
 *
 * 1. Values are rendered structurally, never JSON.stringify'd. A reviewer
 *    deciding whether to authorize a production change should not have to
 *    parse `{"deploymentId":"4c66…","failedAt":1786128082050}` to find out
 *    what they are approving.
 * 2. Fields whose content originated with the requester rather than the
 *    server's own lookup are visually distinguished (dashed, amber, tagged).
 *    This is the highest-value injection target in the system: free text
 *    engineered to read like a server-verified reassurance, sitting inches
 *    from genuinely server-derived data. Separating them is the mitigation.
 *
 * All values go through plain JSX text interpolation, so nothing here can
 * render as markup regardless of what it contains.
 */

/** Fields the server echoes back from the request rather than deriving. Keep in sync with the prepare_* preview schemas. */
const CALLER_SUPPLIED = new Set(["title", "severity"]);

const LABELS: Record<string, string> = {
  environment: "Environment",
  release: "Release",
  previousAttempt: "Previous attempt",
  currentActiveRelease: "Currently active",
  targetRelease: "Rolling back to",
  targetReleaseLastSucceededAt: "Last succeeded",
  linkedDeployment: "Linked deployment",
  title: "Incident title",
  severity: "Severity",
};

function humanizeKey(key: string): string {
  return LABELS[key] ?? key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function renderValue(value: unknown): React.ReactNode {
  if (value === null || value === undefined) return <span className="hint">none</span>;
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return looksLikeTimestamp(value) ? <Timestamp value={value} /> : String(value);
  if (typeof value === "string") return value;

  if (isRecord(value)) {
    // The recurring shapes in these previews are {id, version} for a release
    // and {deploymentId, failedAt} for an attempt -- render them as a phrase.
    const parts: React.ReactNode[] = [];
    if (typeof value["version"] === "string") parts.push(<strong key="v">{value["version"]}</strong>);
    for (const key of ["id", "deploymentId", "releaseId", "incidentId"]) {
      const id = value[key];
      if (typeof id === "string") {
        parts.push(<ShortId key={key} value={id} />);
        break;
      }
    }
    for (const key of ["failedAt", "succeededAt", "createdAt", "lastSucceededAt"]) {
      const at = value[key];
      if (typeof at === "number") {
        parts.push(
          <span key={key} className="hint">
            {key.replace(/At$/, "").replace(/^./, (c) => c.toLowerCase())} <Timestamp value={at} />
          </span>,
        );
        break;
      }
    }
    if (parts.length > 0) {
      return (
        <span className="row" style={{ gap: "0.4rem" }}>
          {parts}
        </span>
      );
    }
  }

  return <code className="mono">{JSON.stringify(value)}</code>;
}

/** Epoch-ms in a plausible range; the previews carry no other large integers. */
function looksLikeTimestamp(value: number): boolean {
  return value > 1_000_000_000_000 && value < 4_000_000_000_000;
}

export function ImpactPreviewCard({ preview }: { preview: Record<string, unknown> }) {
  const entries = Object.entries(preview);
  const hasCallerSupplied = entries.some(([key]) => CALLER_SUPPLIED.has(key));

  return (
    <>
      {entries.map(([key, value]) => {
        const provenance: Provenance = CALLER_SUPPLIED.has(key) ? "unverified" : "trusted";
        return (
          <ProvenanceField
            key={key}
            label={humanizeKey(key)}
            provenance={provenance}
            {...(provenance === "unverified" ? { note: "Submitted by the requester — not independently verified" } : {})}
          >
            {renderValue(value)}
          </ProvenanceField>
        );
      })}
      {hasCallerSupplied ? <ProvenanceLegend /> : null}
    </>
  );
}
