import { createRequire } from "node:module";
import path from "node:path";

const WASM_FILE = "tree-sitter-rust.wasm";

/**
 * Absolute path of the Rust grammar .wasm. Normally found inside `tree-sitter-rust`.
 * A bundled server sets GRAMMAR_DIR (docs/DEPLOYMENT.md).
 */
export function rustGrammarPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.GRAMMAR_DIR;
  if (override !== undefined && override !== "") return path.join(override, WASM_FILE);
  return createRequire(import.meta.url).resolve(`tree-sitter-rust/${WASM_FILE}`);
}
