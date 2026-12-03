import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface RubyQueries {
  definitions: string;
  imports: string;
  references: string;
}

let cached: RubyQueries | undefined;

export function loadRubyQueries(env: NodeJS.ProcessEnv = process.env): RubyQueries {
  if (cached !== undefined) return cached;
  const override = env.RUBY_QUERIES_DIR;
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
