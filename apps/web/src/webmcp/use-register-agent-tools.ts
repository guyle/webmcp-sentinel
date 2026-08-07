import { useEffect } from "react";
import { isWebMcpSupported, registerAgentTool } from "./agent-tool-adapter.js";
import { buildAgentTools } from "./tools.js";

/**
 * Registers the fixed set of six tools for the lifetime of an authenticated
 * session. Abort-safe on remount: React StrictMode double-invokes effects in
 * development, which would otherwise attempt double registration -- an
 * AbortController per mount, aborted on cleanup, is also the only
 * unregistration mechanism WebMCP provides (there is no `removeTool()`).
 */
export function useRegisterAgentTools(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || !isWebMcpSupported()) return;

    const controller = new AbortController();
    for (const tool of buildAgentTools()) {
      registerAgentTool(tool, controller.signal);
    }

    return () => controller.abort();
  }, [enabled]);
}
