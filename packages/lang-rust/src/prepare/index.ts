import type { PluginProjectInfo, ProjectContext } from "@repoatlas/plugin-api";
import { toPosixPath } from "@repoatlas/schema";
import { type CargoCrate, type CargoDependency, parseCargoToml } from "./cargo.ts";

export { type CargoCrate, type CargoDependency, parseCargoToml } from "./cargo.ts";

export type RustProjectInfo = {
  crates: CargoCrate[];
  dependencies: CargoDependency[];
  manifests: string[];
};

const MAX_MANIFESTS = 100;
const MAX_MANIFEST_BYTES = 1_000_000;

function dirOf(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx < 0 ? "" : filePath.slice(0, idx);
}

function baseName(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx < 0 ? filePath : filePath.slice(idx + 1);
}

export async function rustPrepare(ctx: ProjectContext): Promise<RustProjectInfo> {
  const manifests: string[] = [];
  const crates: CargoCrate[] = [];
  const depMap = new Map<string, CargoDependency>();

  try {
    const cargoPaths: string[] = [];
    for (const file of ctx.allFiles) {
      const p = toPosixPath(file.path);
      if (baseName(p) === "Cargo.toml" && file.bytes <= MAX_MANIFEST_BYTES) cargoPaths.push(p);
    }
    cargoPaths.sort(
      (a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : a > b ? 1 : 0),
    );

    for (const p of cargoPaths.slice(0, MAX_MANIFESTS)) {
      let text: string | undefined;
      try {
        text = await ctx.repo.read(p);
      } catch {
        continue;
      }
      if (text === undefined || text.length > MAX_MANIFEST_BYTES) continue;
      manifests.push(p);
      const parsed = parseCargoToml(text, dirOf(p));
      if (parsed.crate !== undefined) crates.push(parsed.crate);
      for (const dep of parsed.dependencies) {
        if (!depMap.has(dep.identName)) depMap.set(dep.identName, dep);
      }
    }
  } catch {
    // Broken RepoView must not fail analysis.
  }

  return {
    crates,
    dependencies: [...depMap.values()].sort((a, b) =>
      a.identName < b.identName ? -1 : a.identName > b.identName ? 1 : 0,
    ),
    manifests,
  };
}

export function readRustProjectInfo(info: PluginProjectInfo | undefined): RustProjectInfo {
  const rawCrates = Array.isArray(info?.crates) ? info.crates : [];
  const crates: CargoCrate[] = rawCrates.filter(
    (c): c is CargoCrate =>
      typeof c === "object" &&
      c !== null &&
      typeof (c as CargoCrate).name === "string" &&
      typeof (c as CargoCrate).identName === "string" &&
      typeof (c as CargoCrate).rootDir === "string",
  );
  const rawDeps = Array.isArray(info?.dependencies) ? info.dependencies : [];
  const dependencies: CargoDependency[] = rawDeps.filter(
    (d): d is CargoDependency =>
      typeof d === "object" &&
      d !== null &&
      typeof (d as CargoDependency).packageName === "string" &&
      typeof (d as CargoDependency).identName === "string",
  );
  const manifests = Array.isArray(info?.manifests)
    ? info.manifests.filter((m): m is string => typeof m === "string")
    : [];
  return { crates, dependencies, manifests };
}
