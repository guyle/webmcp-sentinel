import type { ReactNode } from "react";

/**
 * Presentation primitives shared across pages. The provenance components
 * (Provenance, Legend) are the load-bearing ones: distinguishing a
 * server-derived fact from a value the caller merely asserted is the
 * judgement a human approver has to make, so it gets a dedicated visual
 * treatment rather than being left to prose.
 */

export type Provenance = "trusted" | "unverified";

export function Badge({ tone = "neutral", mono, children }: { tone?: "neutral" | "trusted" | "unverified" | "allow" | "deny"; mono?: boolean; children: ReactNode }) {
  return <span className={`badge badge-${tone}${mono ? " badge-scope" : ""}`}>{children}</span>;
}

export function ProvenanceField({ label, provenance, note, children }: { label: string; provenance: Provenance; note?: string; children: ReactNode }) {
  return (
    <div className={`provenance provenance-${provenance}`}>
      <span className="provenance-label">{label}</span>
      <span className="provenance-value">{children}</span>
      {note ? <span className="provenance-note">{note}</span> : null}
    </div>
  );
}

export function ProvenanceLegend() {
  return (
    <div className="legend">
      <span>
        <span className="legend-swatch" style={{ background: "var(--trusted)" }} />
        Server-derived — computed from the database at prepare time
      </span>
      <span>
        <span className="legend-swatch" style={{ background: "var(--unverified)" }} />
        Caller-supplied — echoed back as submitted, not independently verified
      </span>
    </div>
  );
}

/** Full value stays in `title` so nothing is actually hidden from a reviewer who needs it. */
export function ShortId({ value, prefix }: { value: string; prefix?: string }) {
  const short = value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
  return (
    <code className="mono" title={value}>
      {prefix}
      {short}
    </code>
  );
}

const RELATIVE_UNITS: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** Relative for legibility, exact ISO in the tooltip for anyone reconciling against logs. */
export function Timestamp({ value }: { value: number }) {
  const iso = new Date(value).toISOString();
  const diff = value - Date.now();
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

  let label = "just now";
  for (const [unit, ms] of RELATIVE_UNITS) {
    if (Math.abs(diff) >= ms) {
      label = formatter.format(Math.round(diff / ms), unit);
      break;
    }
  }

  return <time dateTime={iso} title={iso}>{label}</time>;
}

export function RiskBadge({ risk }: { risk: string }) {
  if (risk === "write_high") return <Badge tone="deny">high risk — reason required</Badge>;
  if (risk === "write_low") return <Badge tone="trusted">low risk</Badge>;
  return <Badge tone="neutral">{risk}</Badge>;
}

export function StatusBadge({ status }: { status: string }) {
  const tone = status === "approved" ? "allow" : status === "denied" || status === "expired" ? "deny" : "neutral";
  return <Badge tone={tone}>{status}</Badge>;
}

export interface Step {
  readonly label: string;
  readonly state: "done" | "current" | "todo";
}

export function Stepper({ steps }: { steps: readonly Step[] }) {
  return (
    <ol className="stepper">
      {steps.map((step, index) => (
        <li key={step.label} className={`step step-${step.state}`} aria-current={step.state === "current" ? "step" : undefined}>
          <span className="step-num">{step.state === "done" ? "✓" : index + 1}</span>
          {step.label}
        </li>
      ))}
    </ol>
  );
}

export function Alert({ tone, children }: { tone: "error" | "success" | "info"; children: ReactNode }) {
  return (
    <div className={`alert alert-${tone}`} role={tone === "error" ? "alert" : undefined}>
      {children}
    </div>
  );
}
