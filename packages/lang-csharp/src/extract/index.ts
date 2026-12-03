import type { FileExtraction } from "@repoatlas/schema";
import { type ExtractOptions, extractWithSpec } from "@repoatlas/treesitter";
import { csharpSpec } from "../spec/csharp-spec.ts";

export async function extractCSharp(
  file: { path: string; content: string },
  options?: ExtractOptions,
): Promise<FileExtraction> {
  return extractWithSpec(csharpSpec, file, options);
}
