import { useEffect, useState } from "react";
import { Badge } from "./ui.js";

/**
 * Without this, WebMCP being absent is indistinguishable from WebMCP being
 * present but broken -- the Agent Console simply doesn't render and nothing
 * says why. Stating it turns the fallback guarantee into something a visitor
 * can observe rather than take on faith.
 */
export function WebMcpStatus() {
  const [toolCount, setToolCount] = useState<number | null>(null);

  useEffect(() => {
    const modelContext = document.modelContext;
    if (!modelContext) return;

    let cancelled = false;
    modelContext
      .getTools()
      .then((tools) => {
        if (!cancelled) setToolCount(tools.length);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (toolCount === null) {
    return (
      <Badge tone="neutral" >
        WebMCP not detected — fallback UI, identical enforcement
      </Badge>
    );
  }

  return <Badge tone="trusted">WebMCP active — {toolCount} tools registered</Badge>;
}
