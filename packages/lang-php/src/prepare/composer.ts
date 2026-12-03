export interface Psr4Mapping {
  /** Normalized namespace prefix without leading/trailing backslashes, e.g. `"App"` or `"App\\Tests"`. */
  prefix: string;
  /** Repo-relative POSIX directories, e.g. `["src"]`. */
  dirs: string[];
}

export interface ComposerData {
  psr4: Psr4Mapping[];
  requirePackages: string[];
}

function joinDir(baseDir: string, rel: string): string {
  const clean = rel.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (clean === "" || clean === ".") return baseDir;
  return baseDir === "" ? clean : `${baseDir}/${clean}`;
}

function collectPsr4(section: unknown, baseDir: string, out: Psr4Mapping[]): void {
  if (typeof section !== "object" || section === null) return;
  const psr4 = (section as Record<string, unknown>)["psr-4"];
  if (typeof psr4 !== "object" || psr4 === null) return;
  for (const [rawPrefix, rawDirs] of Object.entries(psr4)) {
    const prefix = rawPrefix.replace(/^\\+|\\+$/g, "");
    const dirList = Array.isArray(rawDirs)
      ? rawDirs.filter((d): d is string => typeof d === "string")
      : typeof rawDirs === "string"
        ? [rawDirs]
        : [];
    if (dirList.length > 0) {
      out.push({ prefix, dirs: dirList.map((d) => joinDir(baseDir, d)) });
    }
  }
}

function collectRequires(section: unknown, out: Set<string>): void {
  if (typeof section !== "object" || section === null) return;
  for (const pkg of Object.keys(section)) {
    if (pkg.includes("/")) out.add(pkg);
  }
}

/** Parses `composer.json` text (never throws). */
export function parseComposerJson(text: string, manifestDir: string): ComposerData {
  try {
    const doc = JSON.parse(text) as unknown;
    if (typeof doc !== "object" || doc === null) return { psr4: [], requirePackages: [] };
    const obj = doc as Record<string, unknown>;
    const psr4: Psr4Mapping[] = [];
    collectPsr4(obj.autoload, manifestDir, psr4);
    collectPsr4(obj["autoload-dev"], manifestDir, psr4);
    const reqs = new Set<string>();
    collectRequires(obj.require, reqs);
    collectRequires(obj["require-dev"], reqs);
    return {
      psr4: psr4.sort((a, b) => b.prefix.length - a.prefix.length),
      requirePackages: [...reqs].sort(),
    };
  } catch {
    return { psr4: [], requirePackages: [] };
  }
}
