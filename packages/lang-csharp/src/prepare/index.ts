import type { PluginProjectInfo, ProjectContext } from "@repoatlas/plugin-api";
import { toPosixPath } from "@repoatlas/schema";
import { csprojPackageIds } from "./csproj.ts";

export { csprojPackageIds, isPlainPackageId } from "./csproj.ts";

export type CSharpProjectInfo = {
  packageIds: string[];
  manifests: string[];
};

const MAX_MANIFESTS = 100;
const MAX_MANIFEST_BYTES = 1_000_000;
const MAX_PACKAGES = 2_000;

function isCsManifest(path: string): boolean {
  const lower = path.toLowerCase();
  const base = lower.slice(lower.lastIndexOf("/") + 1);
  return lower.endsWith(".csproj") || base === "directory.packages.props";
}

function manifestPaths(ctx: ProjectContext): string[] {
  const found: string[] = [];
  for (const file of ctx.allFiles) {
    const p = toPosixPath(file.path);
    if (isCsManifest(p) && file.bytes <= MAX_MANIFEST_BYTES) found.push(p);
  }
  return found
    .sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, MAX_MANIFESTS);
}

/** Reads `.csproj` and `Directory.Packages.props` files for NuGet package IDs. Never throws. */
export async function csharpPrepare(ctx: ProjectContext): Promise<CSharpProjectInfo> {
  const packages = new Set<string>();
  const manifests: string[] = [];
  try {
    for (const p of manifestPaths(ctx)) {
      let text: string | undefined;
      try {
        text = await ctx.repo.read(p);
      } catch {
        continue;
      }
      if (text === undefined || text.length > MAX_MANIFEST_BYTES) continue;
      manifests.push(p);
      for (const id of csprojPackageIds(text)) packages.add(id);
    }
  } catch {
    // A broken RepoView must not fail the analysis.
  }
  return { packageIds: [...packages].sort().slice(0, MAX_PACKAGES), manifests };
}

export function readCSharpProjectInfo(info: PluginProjectInfo | undefined): CSharpProjectInfo {
  const rawPkgs = info?.packageIds;
  const packageIds = Array.isArray(rawPkgs)
    ? rawPkgs.filter((p): p is string => typeof p === "string")
    : [];
  const rawManifests = info?.manifests;
  const manifests = Array.isArray(rawManifests)
    ? rawManifests.filter((m): m is string => typeof m === "string")
    : [];
  return { packageIds, manifests };
}
