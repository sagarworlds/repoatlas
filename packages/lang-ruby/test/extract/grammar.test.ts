import { verifyGrammars } from "@repoatlas/treesitter";
import { describe, expect, it } from "vitest";
import { rubyGrammarPath } from "../../src/grammar.ts";
import { rubySpec } from "../../src/spec/ruby-spec.ts";

describe("Ruby grammar", () => {
  it("loads tree-sitter-ruby.wasm cleanly", async () => {
    const results = await verifyGrammars([rubyGrammarPath()]);
    expect(results).toHaveLength(1);
    expect(results[0]?.ok).toBe(true);
    expect(results[0]?.abiVersion).toBeGreaterThanOrEqual(14);
  });

  it("compiles all Ruby tree-sitter queries", () => {
    expect(rubySpec.queries.definitions.length).toBeGreaterThan(0);
    expect(rubySpec.queries.imports.length).toBeGreaterThan(0);
    expect(rubySpec.queries.references.length).toBeGreaterThan(0);
  });
});
