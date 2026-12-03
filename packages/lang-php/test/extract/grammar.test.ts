import { verifyGrammars } from "@repoatlas/treesitter";
import { describe, expect, it } from "vitest";
import { phpGrammarPath } from "../../src/grammar.ts";
import { phpSpec } from "../../src/spec/php-spec.ts";

describe("PHP grammar", () => {
  it("loads tree-sitter-php.wasm cleanly", async () => {
    const results = await verifyGrammars([phpGrammarPath()]);
    expect(results).toHaveLength(1);
    expect(results[0]?.ok).toBe(true);
    expect(results[0]?.abiVersion).toBeGreaterThanOrEqual(14);
  });

  it("compiles all PHP tree-sitter queries", () => {
    expect(phpSpec.queries.definitions.length).toBeGreaterThan(0);
    expect(phpSpec.queries.imports.length).toBeGreaterThan(0);
    expect(phpSpec.queries.references.length).toBeGreaterThan(0);
  });
});
