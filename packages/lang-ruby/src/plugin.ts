import type { LanguagePlugin, RepoFile, SourceFile } from "@repoatlas/plugin-api";
import type { FileExtraction } from "@repoatlas/schema";
import { extractRuby } from "./extract/index.ts";
import { rubyPrepare } from "./prepare/index.ts";
import { rubyResolve } from "./resolve/index.ts";

export function isRubySource(filePath: string): boolean {
  return filePath.endsWith(".rb");
}

function failedExtraction(file: SourceFile): FileExtraction {
  return {
    file: file.path,
    language: "ruby",
    definitions: [],
    imports: [],
    references: [],
    parseErrors: 1,
  };
}

export const rubyPlugin: LanguagePlugin = {
  id: "ruby",
  version: "1",
  languages: ["ruby"],
  tier: 1,

  detect: (files: RepoFile[]) => files.filter((f) => isRubySource(f.path)),

  prepare: (ctx) => rubyPrepare(ctx),

  async extract(file) {
    try {
      return await extractRuby({ path: file.path, content: file.content });
    } catch {
      return failedExtraction(file);
    }
  },

  resolve: (input) => rubyResolve(input),
};
