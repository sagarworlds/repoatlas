import type { TreeSitterLanguageSpec } from "@repoatlas/treesitter";
import { postProcessPhp } from "../extract/post-process.ts";
import { phpGrammarPath } from "../grammar.ts";
import { loadPhpQueries } from "./queries.ts";
import { inferPhpReceiverType } from "./receiver-type.ts";
import { phpSignature } from "./signature.ts";

export const phpSpec: TreeSitterLanguageSpec = {
  language: "php",
  grammarWasm: () => phpGrammarPath(),
  extensions: [".php"],
  queries: loadPhpQueries(),
  scopes: {
    containerTypes: [],
    selfNames: ["$this", "self", "static"],
    superNames: ["parent"],
  },
  signature: (node) => phpSignature(node),
  inferReceiverType: inferPhpReceiverType,
  postProcess: postProcessPhp,
};
