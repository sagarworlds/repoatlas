import type { FileExtraction } from "@repoatlas/schema";
import { type ExtractOptions, extractWithSpec } from "@repoatlas/treesitter";
import { rubySpec } from "../spec/ruby-spec.ts";

export async function extractRuby(
  file: { path: string; content: string },
  options?: ExtractOptions,
): Promise<FileExtraction> {
  return extractWithSpec(rubySpec, file, options);
}
