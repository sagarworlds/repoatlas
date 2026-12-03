import type { TreeSitterLanguageSpec } from "@repoatlas/treesitter";
import { postProcessRust } from "../extract/post-process.ts";
import { rustGrammarPath } from "../grammar.ts";
import { loadRustQueries } from "./queries.ts";
import { inferRustReceiverType } from "./receiver-type.ts";
import { rustSignature } from "./signature.ts";

export const rustSpec: TreeSitterLanguageSpec = {
  language: "rust",
  grammarWasm: () => rustGrammarPath(),
  extensions: [".rs"],
  queries: loadRustQueries(),
  scopes: {
    containerTypes: [],
    selfNames: ["self", "Self"],
    superNames: ["super"],
  },
  signature: (node) => rustSignature(node),
  inferReceiverType: inferRustReceiverType,
  postProcess: postProcessRust,
};
