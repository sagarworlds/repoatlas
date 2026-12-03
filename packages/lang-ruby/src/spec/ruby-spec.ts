import type { TreeSitterLanguageSpec } from "@repoatlas/treesitter";
import { postProcessRuby } from "../extract/post-process.ts";
import { rubyGrammarPath } from "../grammar.ts";
import { loadRubyQueries } from "./queries.ts";
import { inferRubyReceiverType } from "./receiver-type.ts";
import { rubySignature } from "./signature.ts";

export const rubySpec: TreeSitterLanguageSpec = {
  language: "ruby",
  grammarWasm: () => rubyGrammarPath(),
  extensions: [".rb"],
  queries: loadRubyQueries(),
  scopes: {
    containerTypes: ["class", "module"],
    selfNames: ["self"],
    superNames: ["super"],
  },
  signature: (node) => rubySignature(node),
  inferReceiverType: inferRubyReceiverType,
  postProcess: postProcessRuby,
};
