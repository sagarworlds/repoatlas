import type { FileExtraction } from "@repoatlas/schema";
import { type ExtractOptions, extractWithSpec } from "@repoatlas/treesitter";
import { phpSpec } from "../spec/php-spec.ts";

export async function extractPhp(
  file: { path: string; content: string },
  options?: ExtractOptions,
): Promise<FileExtraction> {
  return extractWithSpec(phpSpec, file, options);
}
