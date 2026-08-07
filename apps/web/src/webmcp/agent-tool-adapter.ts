import type { ModelContextTool } from "./types.js";

/** `'modelContext' in document` per docs/adr/0001-architecture.md Decision 1 -- not a feature-sniff on a specific method, matching how the spec gates the whole surface. */
export function isWebMcpSupported(): boolean {
  return "modelContext" in document;
}

/**
 * Fire-and-forget: registerTool()'s rejection is logged and swallowed, never
 * thrown synchronously, so call sites never need an `if (supported)` branch
 * (docs/adr/0001-architecture.md Decision 1). No-ops silently when
 * unsupported, for the same reason.
 */
export function registerAgentTool(tool: ModelContextTool, signal: AbortSignal): void {
  if (!isWebMcpSupported()) return;

  document.modelContext
    ?.registerTool(tool, { signal })
    .catch((error: unknown) => {
      console.error(`WebMCP tool registration failed for "${tool.name}":`, error);
    });
}
