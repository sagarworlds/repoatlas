import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface RustQueries {
  definitions: string;
  imports: string;
  references: string;
}

let cached: RustQueries | undefined;

export function loadRustQueries(env: NodeJS.ProcessEnv = process.env): RustQueries {
  if (cached !== undefined) return cached;
  const override = env.RUST_QUERIES_DIR;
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
