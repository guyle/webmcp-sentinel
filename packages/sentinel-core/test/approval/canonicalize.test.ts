import { describe, expect, it } from "vitest";
import { canonicalize } from "../../src/approval/canonicalize.js";

describe("canonicalize", () => {
  it("produces identical output regardless of top-level key order", () => {
    const a = canonicalize({ b: 1, a: 2, c: 3 });
    const b = canonicalize({ a: 2, c: 3, b: 1 });
    expect(a).toBe(b);
  });

  it("sorts keys recursively at every nesting level", () => {
    const a = canonicalize({ z: { y: 1, x: 2 }, a: [{ q: 1, p: 2 }] });
    const b = canonicalize({ a: [{ p: 2, q: 1 }], z: { x: 2, y: 1 } });
    expect(a).toBe(b);
  });

  it("is stable across repeated calls with unicode content", () => {
    const value = { name: "Résumé 名前 🚀" };
    expect(canonicalize(value)).toBe(canonicalize(value));
  });

  it("does not treat NFC and NFD forms of the same visual string as equal", () => {
    // NFC: single precomposed codepoint U+00E9 ("e with acute accent").
    // NFD: "e" (U+0065) followed by a combining acute accent (U+0301).
    // Both render identically but are different byte sequences -- written
    // as explicit \u escapes so the distinction is unambiguous in source.
    // Deliberately NOT normalized by canonicalize() -- see its doc comment.
    const nfc = canonicalize({ value: "é" });
    const nfd = canonicalize({ value: "é" });
    expect(nfc).not.toBe(nfd);
    expect((JSON.parse(nfc) as { value: string }).value.normalize("NFC")).toBe(
      (JSON.parse(nfd) as { value: string }).value.normalize("NFC"),
    );
  });

  it("is stable across equivalent numeric literal forms", () => {
    expect(canonicalize({ n: 1.0 })).toBe(canonicalize({ n: 1 }));
    expect(canonicalize({ n: 1e2 })).toBe(canonicalize({ n: 100 }));
  });

  it("distinguishes different values at any depth", () => {
    const a = canonicalize({ target: "release-1", parameters: { count: 1 } });
    const b = canonicalize({ target: "release-1", parameters: { count: 2 } });
    expect(a).not.toBe(b);
  });

  it("preserves array order (arrays are not sorted)", () => {
    const a = canonicalize({ items: [1, 2, 3] });
    const b = canonicalize({ items: [3, 2, 1] });
    expect(a).not.toBe(b);
  });
});
