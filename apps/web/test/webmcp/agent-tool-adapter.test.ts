// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { isWebMcpSupported, registerAgentTool } from "../../src/webmcp/agent-tool-adapter.js";
import type { ModelContext, ModelContextTool } from "../../src/webmcp/types.js";

function fakeTool(): ModelContextTool {
  return {
    name: "test_tool",
    description: "A tool for testing.",
    execute: () => Promise.resolve("ok"),
  };
}

afterEach(() => {
  Reflect.deleteProperty(document, "modelContext");
  vi.restoreAllMocks();
});

describe("isWebMcpSupported", () => {
  it("is false when document.modelContext is absent", () => {
    expect(isWebMcpSupported()).toBe(false);
  });

  it("is true when document.modelContext is present", () => {
    Object.defineProperty(document, "modelContext", { value: {}, configurable: true });
    expect(isWebMcpSupported()).toBe(true);
  });
});

describe("registerAgentTool", () => {
  it("no-ops without throwing when unsupported", () => {
    const controller = new AbortController();
    expect(() => registerAgentTool(fakeTool(), controller.signal)).not.toThrow();
  });

  it("passes the correctly-shaped tool object and signal when supported", () => {
    const registerTool = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document, "modelContext", {
      value: { registerTool } as unknown as ModelContext,
      configurable: true,
    });

    const tool = fakeTool();
    const controller = new AbortController();
    registerAgentTool(tool, controller.signal);

    expect(registerTool).toHaveBeenCalledTimes(1);
    expect(registerTool).toHaveBeenCalledWith(tool, { signal: controller.signal });
  });

  it("swallows and logs a rejected registration promise", async () => {
    const registerTool = vi.fn().mockRejectedValue(new Error("registration failed"));
    Object.defineProperty(document, "modelContext", {
      value: { registerTool } as unknown as ModelContext,
      configurable: true,
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const controller = new AbortController();
    expect(() => registerAgentTool(fakeTool(), controller.signal)).not.toThrow();

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls[0]?.[0]).toContain("test_tool");
  });
});
