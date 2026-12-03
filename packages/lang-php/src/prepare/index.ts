import type { PluginProjectInfo, ProjectContext } from "@repoatlas/plugin-api";
import { toPosixPath } from "@repoatlas/schema";
import { type Psr4Mapping, parseComposerJson } from "./composer.ts";

export { type ComposerData, type Psr4Mapping, parseComposerJson } from "./composer.ts";

export type PhpProjectInfo = {
  psr4: Psr4Mapping[];
  requirePackages: string[];
  manifests: string[];
};

const MAX_MANIFESTS = 50;
const MAX_MANIFEST_BYTES = 1_000_000;

function dirOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

function baseName(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? p : p.slice(i + 1);
}

export async function phpPrepare(ctx: ProjectContext): Promise<PhpProjectInfo> {
  const manifests: string[] = [];
  const psr4: Psr4Mapping[] = [];
  const pkgs = new Set<string>();

  try {
    const paths: string[] = [];
    for (const f of ctx.allFiles) {
      const p = toPosixPath(f.path);
      if (baseName(p) === "composer.json" && f.bytes <= MAX_MANIFEST_BYTES) paths.push(p);
    }
    paths.sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : a > b ? 1 : 0));

    for (const p of paths.slice(0, MAX_MANIFESTS)) {
      let text: string | undefined;
      try {
        text = await ctx.repo.read(p);
      } catch {
        continue;
      }
      if (text === undefined || text.length > MAX_MANIFEST_BYTES) continue;
      manifests.push(p);
      const parsed = parseComposerJson(text, dirOf(p));
      psr4.push(...parsed.psr4);
      for (const pkg of parsed.requirePackages) pkgs.add(pkg);
    }
  } catch {
    // Broken RepoView must not fail analysis.
  }

  return {
    psr4: psr4.sort((a, b) => b.prefix.length - a.prefix.length),
    requirePackages: [...pkgs].sort(),
    manifests,
  };
}

export function readPhpProjectInfo(info: PluginProjectInfo | undefined): PhpProjectInfo {
  const rawPsr4 = Array.isArray(info?.psr4) ? info.psr4 : [];
  const psr4: Psr4Mapping[] = rawPsr4.filter(
    (m): m is Psr4Mapping =>
      typeof m === "object" &&
      m !== null &&
      typeof (m as Psr4Mapping).prefix === "string" &&
      Array.isArray((m as Psr4Mapping).dirs),
  );
  const requirePackages = Array.isArray(info?.requirePackages)
    ? info.requirePackages.filter((p): p is string => typeof p === "string")
    : [];
  const manifests = Array.isArray(info?.manifests)
    ? info.manifests.filter((m): m is string => typeof m === "string")
    : [];
  return { psr4, requirePackages, manifests };
}
