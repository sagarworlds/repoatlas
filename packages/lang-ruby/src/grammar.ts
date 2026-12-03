import { createRequire } from "node:module";
import path from "node:path";

const WASM_FILE = "tree-sitter-ruby.wasm";

/**
 * Absolute path of the Ruby grammar .wasm. Normally found inside `tree-sitter-ruby`.
 * A bundled server sets GRAMMAR_DIR (docs/DEPLOYMENT.md).
 */
export function rubyGrammarPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.GRAMMAR_DIR;
  if (override !== undefined && override !== "") return path.join(override, WASM_FILE);
  return createRequire(import.meta.url).resolve(`tree-sitter-ruby/${WASM_FILE}`);
}
