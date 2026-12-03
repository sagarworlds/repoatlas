import { createRequire } from "node:module";
import path from "node:path";

const WASM_FILE = "tree-sitter-php.wasm";

/**
 * Absolute path of the PHP grammar .wasm. Normally found inside `tree-sitter-php`.
 * A bundled server sets GRAMMAR_DIR (docs/DEPLOYMENT.md).
 */
export function phpGrammarPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.GRAMMAR_DIR;
  if (override !== undefined && override !== "") return path.join(override, WASM_FILE);
  return createRequire(import.meta.url).resolve(`tree-sitter-php/${WASM_FILE}`);
}
