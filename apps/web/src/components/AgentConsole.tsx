import { useEffect, useState } from "react";
import type { RegisteredTool } from "../webmcp/types.js";

/**
 * A clearly-labeled dev-tool panel standing in for a live LLM agent
 * (docs/adr/0001-architecture.md Decision 2): a human picks a tool this
 * session already registered via WebMCP, edits its JSON arguments, and
 * invokes it through `document.modelContext.executeTool` -- a real
 * registration, a real `execute` callback, a real server round-trip.
 * `executeTool` is a Chrome-only extension with no spec counterpart, so this
 * only renders anything once `getTools()` proves WebMCP is actually present.
 * It carries no security responsibility: it is one more untrusted caller of
 * the same HTTP endpoints the ordinary UI uses.
 */
export function AgentConsole() {
  const [tools, setTools] = useState<readonly RegisteredTool[]>([]);
  const [selectedName, setSelectedName] = useState("");
  const [argsText, setArgsText] = useState("{}");
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invoking, setInvoking] = useState(false);

  useEffect(() => {
    const modelContext = document.modelContext;
    if (!modelContext) return;

    let cancelled = false;
    function refresh() {
      modelContext
        ?.getTools()
        .then((fetched) => {
          if (!cancelled) setTools(fetched);
        })
        .catch(() => undefined);
    }

    refresh();
    modelContext.ontoolchange = refresh;
    return () => {
      cancelled = true;
      modelContext.ontoolchange = null;
    };
  }, []);

  async function handleInvoke() {
    setError(null);
    setResult(null);

    const executeTool = document.modelContext?.executeTool;
    if (!executeTool) {
      setError("This browser's WebMCP implementation does not expose executeTool (a Chrome-only extension, not in the spec).");
      return;
    }

    let parsedArgs: unknown;
    try {
      parsedArgs = JSON.parse(argsText);
    } catch {
      setError("Arguments must be valid JSON.");
      return;
    }
    if (typeof parsedArgs !== "object" || parsedArgs === null || Array.isArray(parsedArgs)) {
      setError("Arguments must be a JSON object.");
      return;
    }

    setInvoking(true);
    try {
      const output = await executeTool(selectedName, JSON.stringify(parsedArgs));
      setResult(typeof output === "string" ? output : JSON.stringify(output, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Tool invocation failed.");
    } finally {
      setInvoking(false);
    }
  }

  if (tools.length === 0) return null;

  return (
    <section className="agent-console" aria-label="Agent Console" data-dev-tool="true">
      <div className="card">
      <h2>Agent Console (dev tool)</h2>
      <p>
        <em>
          Stands in for an AI agent. Registration, the tool&apos;s execute callback, and the server round-trip below
          are real; only the decision to invoke a tool is human-driven here instead of LLM-driven.
        </em>
      </p>
      <label>
        Tool
        <select value={selectedName} onChange={(event) => setSelectedName(event.target.value)}>
          <option value="">Select a tool...</option>
          {tools.map((tool) => (
            <option key={tool.name} value={tool.name}>
              {tool.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Arguments (JSON)
        <textarea value={argsText} onChange={(event) => setArgsText(event.target.value)} rows={4} />
      </label>
      <button type="button" className="btn-primary" disabled={!selectedName || invoking} onClick={() => void handleInvoke()}>
        {invoking ? "Invoking..." : "Invoke"}
      </button>
      {error ? <p className="alert alert-error" role="alert">{error}</p> : null}
      {result ? <pre className="console-out">{result}</pre> : null}
      </div>
    </section>
  );
}
