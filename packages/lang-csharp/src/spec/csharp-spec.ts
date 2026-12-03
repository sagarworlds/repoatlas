import type { TreeSitterLanguageSpec } from "@repoatlas/treesitter";
import { postProcessCSharp } from "../extract/post-process.ts";
import { csharpGrammarPath } from "../grammar.ts";
import { loadCSharpQueries } from "./queries.ts";
import { inferCSharpReceiverType } from "./receiver-type.ts";
import { csharpSignature } from "./signature.ts";

/**
 * The C# language spec for the generic tree-sitter engine.
 * `containerTypes` is empty because `definitions.scm` emits `definition.method` directly.
 */
export const csharpSpec: TreeSitterLanguageSpec = {
  language: "csharp",
  grammarWasm: () => csharpGrammarPath(),
  extensions: [".cs"],
  queries: loadCSharpQueries(),
  scopes: {
    containerTypes: [],
    selfNames: ["this"],
    superNames: ["base"],
  },
  signature: (node) => csharpSignature(node),
  inferReceiverType: inferCSharpReceiverType,
  postProcess: postProcessCSharp,
};
