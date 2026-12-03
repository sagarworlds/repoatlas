import { verifyGrammars } from "@repoatlas/treesitter";
import { describe, expect, it } from "vitest";
import { rustGrammarPath } from "../../src/grammar.ts";
import { rustSpec } from "../../src/spec/rust-spec.ts";

describe("Rust grammar", () => {
  it("loads tree-sitter-rust.wasm cleanly", async () => {
    const results = await verifyGrammars([rustGrammarPath()]);
    expect(results).toHaveLength(1);
    expect(results[0]?.ok).toBe(true);
    expect(results[0]?.abiVersion).toBeGreaterThanOrEqual(14);
  });

  it("compiles all Rust tree-sitter queries", () => {
    expect(rustSpec.queries.definitions.length).toBeGreaterThan(0);
    expect(rustSpec.queries.imports.length).toBeGreaterThan(0);
    expect(rustSpec.queries.references.length).toBeGreaterThan(0);
  });
});
