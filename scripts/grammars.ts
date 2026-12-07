// Which .wasm files ship in <bundle>/app/grammars. One line per language.
import { copyFileSync, cpSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { findPackageDir } from "./bundle-deps.ts";

export interface GrammarFile {
  /** npm package that contains the file. */
  pkg: string;
  /** File name inside the package folder; it is copied with the same name. */
  file: string;
  /** Workspace package folder (relative to the repo root) from which `pkg` is resolvable. */
  from: string;
}

/** The web-tree-sitter runtime plus one entry per language grammar. */
export const GRAMMAR_FILES: readonly GrammarFile[] = [
  { pkg: "web-tree-sitter", file: "web-tree-sitter.wasm", from: "packages/treesitter" },
  { pkg: "tree-sitter-python", file: "tree-sitter-python.wasm", from: "packages/lang-python" },
  { pkg: "tree-sitter-go", file: "tree-sitter-go.wasm", from: "packages/lang-go" },
  { pkg: "tree-sitter-java", file: "tree-sitter-java.wasm", from: "packages/lang-java" },
  { pkg: "tree-sitter-c-sharp", file: "tree-sitter-c_sharp.wasm", from: "packages/lang-csharp" },
  { pkg: "tree-sitter-rust", file: "tree-sitter-rust.wasm", from: "packages/lang-rust" },
  { pkg: "tree-sitter-php", file: "tree-sitter-php.wasm", from: "packages/lang-php" },
  { pkg: "tree-sitter-ruby", file: "tree-sitter-ruby.wasm", from: "packages/lang-ruby" },
];

/** Folder name inside the app folder. Must match apps/api/src/config.ts. */
export const GRAMMARS_DIR_NAME = "grammars";

/** Pure: absolute source path of one entry. Throws if the package is not installed. */
export function grammarSourcePath(entry: GrammarFile, repoRoot: string): string {
  const pkgDir = findPackageDir(entry.pkg, path.join(repoRoot, ...entry.from.split("/")));
  return path.join(pkgDir, entry.file);
}

/** Copies every entry into <appDir>/grammars. Fails loudly if a file is missing. */
export function copyGrammars(
  appDir: string,
  repoRoot: string,
  entries: readonly GrammarFile[] = GRAMMAR_FILES,
): string[] {
  const dest = path.join(appDir, GRAMMARS_DIR_NAME);
  mkdirSync(dest, { recursive: true });
  const copied: string[] = [];
  for (const entry of entries) {
    const src = grammarSourcePath(entry, repoRoot);
    if (!existsSync(src)) {
      throw new Error(`Grammar file missing: ${src} (package ${entry.pkg}). Run pnpm install.`);
    }
    copyFileSync(src, path.join(dest, entry.file));
    copied.push(entry.file);
  }
  return copied;
}

/** Extra data folders copied into the app folder, each exposed to the server by an env var. */
export interface DataDir {
  env: string;
  /** Source folder relative to the repo root. */
  from: string;
  /** Destination relative to the app folder (forward slashes). */
  dest: string;
}

export const DATA_DIRS: readonly DataDir[] = [
  { env: "PYTHON_QUERIES_DIR", from: "packages/lang-python/queries", dest: "queries/python" },
  { env: "GO_QUERIES_DIR", from: "packages/lang-go/queries", dest: "queries/go" },
  { env: "JAVA_QUERIES_DIR", from: "packages/lang-java/queries", dest: "queries/java" },
  { env: "CSHARP_QUERIES_DIR", from: "packages/lang-csharp/queries", dest: "queries/csharp" },
  { env: "RUST_QUERIES_DIR", from: "packages/lang-rust/queries", dest: "queries/rust" },
  { env: "PHP_QUERIES_DIR", from: "packages/lang-php/queries", dest: "queries/php" },
  { env: "RUBY_QUERIES_DIR", from: "packages/lang-ruby/queries", dest: "queries/ruby" },
];

/** Copies each data folder into the app folder. Fails loudly if a source is missing. */
export function copyDataDirs(
  appDir: string,
  repoRoot: string,
  entries: readonly DataDir[] = DATA_DIRS,
): void {
  for (const entry of entries) {
    const src = path.join(repoRoot, ...entry.from.split("/"));
    if (!existsSync(src)) throw new Error(`Data folder missing: ${src}`);
    cpSync(src, path.join(appDir, ...entry.dest.split("/")), { recursive: true });
  }
}

/**
 * JavaScript prepended to server.js. HttpPlatformHandler cannot set environment variables,
 * and ES module imports run before the rest of the file, so the defaults must be set in a
 * banner (it runs first, before any bundled module such as the Python plugin reads them).
 * The app folder is three levels above <app>/apps/api/dist/server.js. An explicit
 * environment variable always wins; a folder that does not exist is skipped.
 */
export function renderEnvDefaultsBanner(
  dataDirs: readonly DataDir[] = DATA_DIRS,
  grammarsDir: string = GRAMMARS_DIR_NAME,
): string {
  const entries: Array<[string, string]> = [
    ["GRAMMAR_DIR", grammarsDir],
    ["TREE_SITTER_WASM_DIR", grammarsDir],
    ...dataDirs.map((d): [string, string] => [d.env, d.dest]),
  ];
  return [
    'import { existsSync as __existsSync } from "node:fs";',
    'import { join as __join, resolve as __resolve } from "node:path";',
    "{",
    '  const appRoot = __resolve(__dirname, "..", "..", "..");',
    '  const envFile = __resolve(appRoot, "..", ".env");',
    "  if (__existsSync(envFile)) process.loadEnvFile(envFile);",
    `  for (const [name, rel] of ${JSON.stringify(entries)}) {`,
    "    const dir = __join(appRoot, ...rel.split('/'));",
    '    if ((process.env[name] ?? "") === "" && __existsSync(dir)) process.env[name] = dir;',
    "  }",
    "}",
  ].join("\n");
}
