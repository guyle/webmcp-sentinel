/**
 * Hand-declared against the WebMCP spec IDL, not a published `@types`
 * package -- the platform is Chrome-only, behind a flag, and churning
 * (`navigator.modelContext` -> `document.modelContext` already happened
 * once). Verified against primary sources: docs/adr/0001-architecture.md,
 * docs/verification-log.md. Only what this app actually uses is declared;
 * `executeTool` is a Chrome-only extension with no spec counterpart,
 * confined to this type and AgentConsole.tsx.
 */
export interface ToolAnnotations {
  readonly readOnlyHint?: boolean;
  readonly untrustedContentHint?: boolean;
}

export type ToolExecuteCallback = (input: Record<string, unknown>) => Promise<unknown>;

export interface ModelContextTool {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly inputSchema?: Record<string, unknown>;
  readonly execute: ToolExecuteCallback;
  readonly annotations?: ToolAnnotations;
}

export type RegisteredTool = ModelContextTool;

export interface ModelContextRegisterToolOptions {
  readonly signal?: AbortSignal;
  readonly exposedTo?: readonly string[];
}

export interface ModelContext {
  registerTool(tool: ModelContextTool, options?: ModelContextRegisterToolOptions): Promise<undefined>;
  getTools(): Promise<readonly RegisteredTool[]>;
  ontoolchange: ((event: Event) => void) | null;
  /** Chrome-only, not in the spec IDL -- see docs/adr/0001-architecture.md Decision 2. */
  readonly executeTool?: (toolName: string, inputJson: string) => Promise<unknown>;
}

declare global {
  interface Document {
    readonly modelContext?: ModelContext;
  }
}
