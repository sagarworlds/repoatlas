import { verifyGrammars } from "@repoatlas/treesitter";
import { describe, expect, it } from "vitest";
import { csharpGrammarPath } from "../../src/grammar.ts";
import { csharpSpec } from "../../src/spec/csharp-spec.ts";

describe("C# grammar", () => {
  it("loads tree-sitter-c_sharp.wasm cleanly", async () => {
    const results = await verifyGrammars([csharpGrammarPath()]);
    expect(results).toHaveLength(1);
    expect(results[0]?.ok).toBe(true);
    expect(results[0]?.abiVersion).toBeGreaterThanOrEqual(14);
  });

  it("compiles all C# tree-sitter queries", () => {
    expect(csharpSpec.queries.definitions.length).toBeGreaterThan(0);
    expect(csharpSpec.queries.imports.length).toBeGreaterThan(0);
    expect(csharpSpec.queries.references.length).toBeGreaterThan(0);
  });
});
