import type { LanguagePlugin, RepoFile, SourceFile } from "@repoatlas/plugin-api";
import type { FileExtraction } from "@repoatlas/schema";
import { extractRust } from "./extract/index.ts";
import { rustPrepare } from "./prepare/index.ts";
import { rustResolve } from "./resolve/index.ts";

export function isRustSource(filePath: string): boolean {
  return filePath.endsWith(".rs");
}

function failedExtraction(file: SourceFile): FileExtraction {
  return {
    file: file.path,
    language: "rust",
    definitions: [],
    imports: [],
    references: [],
    parseErrors: 1,
  };
}

export const rustPlugin: LanguagePlugin = {
  id: "rust",
  version: "1",
  languages: ["rust"],
  tier: 1,

  detect: (files: RepoFile[]) => files.filter((f) => isRustSource(f.path)),

  prepare: (ctx) => rustPrepare(ctx),

  async extract(file) {
    try {
      return await extractRust({ path: file.path, content: file.content });
    } catch {
      return failedExtraction(file);
    }
  },

  resolve: (input) => rustResolve(input),
};
