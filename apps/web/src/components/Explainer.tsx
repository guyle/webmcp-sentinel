import type { ReactNode } from "react";

/**
 * A collapsed-by-default disclosure for explaining the mechanism behind
 * whatever is on screen. Collapsed by default deliberately: the app should
 * still read as a working release-operations tool rather than a slide deck,
 * and someone who already understands the pattern shouldn't have to scroll
 * past paragraphs to use it. Native <details> so it needs no state, works
 * without JavaScript, and is keyboard-accessible for free.
 */
export function Explainer({ question, children }: { question: string; children: ReactNode }) {
  return (
    <details className="explainer">
      <summary>{question}</summary>
      <div className="explainer-body">{children}</div>
    </details>
  );
}

export interface EnforcedControl {
  readonly label: string;
  readonly detail: string;
}

/**
 * Shown after a write actually lands. The controls below all ran server-side
 * during the request that just completed -- listing them turns "it worked"
 * into "here is specifically what was checked before it was allowed to
 * work," which is the part a reader is meant to take away.
 */
export function EnforcementSummary({ controls }: { controls: readonly EnforcedControl[] }) {
  return (
    <div className="enforced">
      <p className="enforced-title">What the server verified before allowing this</p>
      <ul className="enforced-list">
        {controls.map((control) => (
          <li key={control.label}>
            <span className="enforced-check" aria-hidden="true">
              ✓
            </span>
            <span>
              <strong>{control.label}</strong>
              <span className="enforced-detail">{control.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
