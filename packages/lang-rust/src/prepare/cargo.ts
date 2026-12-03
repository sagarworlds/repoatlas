import {
  getString,
  getTable,
  getTableList,
  parseToml,
  type TomlTable,
} from "@repoatlas/plugin-api";

export interface CargoCrate {
  name: string;
  /** Rust identifier form (`-` replaced with `_`). */
  identName: string;
  /** Repo-relative POSIX directory holding Cargo.toml ("" for repo root). */
  rootDir: string;
  libPath?: string;
  binPaths: string[];
}

export interface CargoDependency {
  /** Declared package name (for `ext:crates:{name}`). */
  packageName: string;
  /** Identifier used in `use` statements (`-` -> `_`). */
  identName: string;
}

export interface CargoManifestData {
  crate?: CargoCrate;
  workspaceMembers: string[];
  dependencies: CargoDependency[];
}

function normalizeIdent(name: string): string {
  return name.replaceAll("-", "_");
}

function joinPosix(dir: string, rel: string): string {
  const clean = rel.replaceAll("\\", "/").replace(/^\.\//, "");
  return dir === "" ? clean : `${dir}/${clean}`;
}

function collectDeps(table: TomlTable | undefined, out: Map<string, CargoDependency>): void {
  if (table === undefined) return;
  for (const [key, val] of Object.entries(table)) {
    let pkgName = key;
    if (typeof val === "object" && !Array.isArray(val)) {
      const explicitPkg = getString(val, "package");
      if (explicitPkg !== undefined && explicitPkg !== "") pkgName = explicitPkg;
    }
    const identName = normalizeIdent(key);
    out.set(identName, { packageName: pkgName, identName });
  }
}

export function parseCargoToml(text: string, manifestDir: string): CargoManifestData {
  const doc = parseToml(text);
  const pkg = getTable(doc, "package");
  const pkgName = getString(pkg, "name");

  const workspace = getTable(doc, "workspace");
  const rawMembers = workspace?.members;
  const workspaceMembers = Array.isArray(rawMembers)
    ? rawMembers.filter((m): m is string => typeof m === "string")
    : [];

  const depMap = new Map<string, CargoDependency>();
  collectDeps(getTable(doc, "dependencies"), depMap);
  collectDeps(getTable(doc, "dev-dependencies"), depMap);
  collectDeps(getTable(doc, "build-dependencies"), depMap);
  collectDeps(getTable(doc, "workspace", "dependencies"), depMap);

  let crate: CargoCrate | undefined;
  if (pkgName !== undefined && pkgName !== "") {
    const libTable = getTable(doc, "lib");
    const libPathRaw = getString(libTable, "path");
    const binTables = getTableList(doc, "bin");
    const binPaths: string[] = [];
    for (const b of binTables) {
      const p = getString(b, "path");
      const bName = getString(b, "name");
      if (p !== undefined) binPaths.push(joinPosix(manifestDir, p));
      else if (bName !== undefined) binPaths.push(joinPosix(manifestDir, `src/bin/${bName}.rs`));
    }
    crate = {
      name: pkgName,
      identName: normalizeIdent(pkgName),
      rootDir: manifestDir,
      libPath: libPathRaw === undefined ? undefined : joinPosix(manifestDir, libPathRaw),
      binPaths,
    };
  }

  return {
    crate,
    workspaceMembers,
    dependencies: [...depMap.values()].sort((a, b) =>
      a.identName < b.identName ? -1 : a.identName > b.identName ? 1 : 0,
    ),
  };
}
