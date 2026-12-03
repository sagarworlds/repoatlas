import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface CSharpQueries {
  definitions: string;
  imports: string;
  references: string;
}

let cached: CSharpQueries | undefined;

/**
 * Reads queries/*.scm once. Resolved relative to this module, or through
 * CSHARP_QUERIES_DIR for a bundled server.
 */
export function loadCSharpQueries(env: NodeJS.ProcessEnv = process.env): CSharpQueries {
  if (cached !== undefined) return cached;
  const override = env.CSHARP_QUERIES_DIR;
  const dir =
    override !== undefined && override !== ""
      ? override
      : fileURLToPath(new URL("../../queries/", import.meta.url));
  const read = (name: string): string => readFileSync(path.join(dir, name), "utf8");
  cached = {
    definitions: read("definitions.scm"),
    imports: read("imports.scm"),
    references: read("references.scm"),
  };
  return cached;
}
