import type { LanguagePlugin, RepoFile, SourceFile } from "@repoatlas/plugin-api";
import type { FileExtraction } from "@repoatlas/schema";
import { extractCSharp } from "./extract/index.ts";
import { csharpPrepare } from "./prepare/index.ts";
import { csharpResolve } from "./resolve/index.ts";

export function isCSharpSource(filePath: string): boolean {
  return filePath.toLowerCase().endsWith(".cs");
}

function failedExtraction(file: SourceFile): FileExtraction {
  return {
    file: file.path,
    language: "csharp",
    definitions: [],
    imports: [],
    references: [],
    parseErrors: 1,
  };
}

export const csharpPlugin: LanguagePlugin = {
  id: "csharp",
  version: "1",
  languages: ["csharp"],
  tier: 1,

  detect: (files: RepoFile[]) => files.filter((f) => isCSharpSource(f.path)),

  prepare: (ctx) => csharpPrepare(ctx),

  async extract(file) {
    try {
      return await extractCSharp({ path: file.path, content: file.content });
    } catch {
      return failedExtraction(file);
    }
  },

  resolve: (input) => csharpResolve(input),
};
