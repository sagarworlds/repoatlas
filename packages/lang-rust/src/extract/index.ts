import type { FileExtraction } from "@repoatlas/schema";
import { type ExtractOptions, extractWithSpec } from "@repoatlas/treesitter";
import { rustSpec } from "../spec/rust-spec.ts";

export async function extractRust(
  file: { path: string; content: string },
  options?: ExtractOptions,
): Promise<FileExtraction> {
  return extractWithSpec(rustSpec, file, options);
}
