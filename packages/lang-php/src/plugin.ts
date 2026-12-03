import type { LanguagePlugin, RepoFile, SourceFile } from "@repoatlas/plugin-api";
import type { FileExtraction } from "@repoatlas/schema";
import { extractPhp } from "./extract/index.ts";
import { phpPrepare } from "./prepare/index.ts";
import { phpResolve } from "./resolve/index.ts";

export function isPhpSource(filePath: string): boolean {
  return filePath.toLowerCase().endsWith(".php");
}

function failedExtraction(file: SourceFile): FileExtraction {
  return {
    file: file.path,
    language: "php",
    definitions: [],
    imports: [],
    references: [],
    parseErrors: 1,
  };
}

export const phpPlugin: LanguagePlugin = {
  id: "php",
  version: "1",
  languages: ["php"],
  tier: 1,

  detect: (files: RepoFile[]) => files.filter((f) => isPhpSource(f.path)),

  prepare: (ctx) => phpPrepare(ctx),

  async extract(file) {
    try {
      return await extractPhp({ path: file.path, content: file.content });
    } catch {
      return failedExtraction(file);
    }
  },

  resolve: (input) => phpResolve(input),
};
