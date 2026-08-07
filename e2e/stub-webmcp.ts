import type { Page } from "@playwright/test";

/**
 * Tier 2 of the WebMCP testing strategy (docs/implementation-plan.md §1.5):
 * `page.addInitScript` installs a faithful fake `document.modelContext`
 * before the page's own scripts run, so `apps/web/src/webmcp`'s
 * `isWebMcpSupported()` check sees it and registers the real six tools
 * exactly as it would against real Chrome WebMCP support. The fake's
 * `registerTool` genuinely stores what's registered, and its `executeTool`
 * genuinely invokes the registered tool's own `execute` callback -- which
 * calls the real `fetch`, hits the real server, with the real session
 * cookie. Only the platform surface is faked; every other part of the path
 * this exercises is real.
 *
 * Must be called before `page.goto`, since it installs via `addInitScript`
 * (runs before any page script on every subsequent navigation in this page).
 */
export async function installStubbedWebMcp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    interface StubTool {
      name: string;
      execute: (input: Record<string, unknown>) => Promise<unknown>;
    }

    const tools = new Map<string, StubTool>();

    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: {
        registerTool(tool: StubTool, options?: { signal?: AbortSignal }) {
          tools.set(tool.name, tool);
          options?.signal?.addEventListener("abort", () => {
            tools.delete(tool.name);
          });
          return Promise.resolve(undefined);
        },
        getTools() {
          return Promise.resolve(Array.from(tools.values()));
        },
        ontoolchange: null,
        executeTool(toolName: string, inputJson: string) {
          const tool = tools.get(toolName);
          if (!tool) {
            return Promise.reject(new Error(`Unknown tool: ${toolName}`));
          }
          return tool.execute(JSON.parse(inputJson) as Record<string, unknown>);
        },
      },
    });
  });
}

/** Polls getTools() (registration is async) until the named tool is present. */
export async function waitForToolRegistered(page: Page, toolName: string): Promise<void> {
  await page.waitForFunction(async (name: string) => {
    const modelContext = (document as unknown as { modelContext?: { getTools?: () => Promise<Array<{ name: string }>> } }).modelContext;
    if (!modelContext?.getTools) return false;
    const tools = await modelContext.getTools();
    return tools.some((tool) => tool.name === name);
  }, toolName);
}

export interface AgentToolInvocation {
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: string;
}

/** Invokes a registered tool exactly as the Agent Console does, in-page, over the real executeTool. */
export async function invokeAgentTool(page: Page, toolName: string, input: Record<string, unknown>): Promise<AgentToolInvocation> {
  return page.evaluate(
    async ({ toolName, inputJson }) => {
      const modelContext = (document as unknown as { modelContext?: { executeTool?: (name: string, json: string) => Promise<unknown> } })
        .modelContext;
      if (!modelContext?.executeTool) {
        return { ok: false, error: "executeTool not available" };
      }
      try {
        const result = await modelContext.executeTool(toolName, inputJson);
        return { ok: true, result };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    { toolName, inputJson: JSON.stringify(input) },
  );
}
