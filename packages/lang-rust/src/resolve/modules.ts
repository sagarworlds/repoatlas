import type { FileExtraction, GraphEdge } from "@repoatlas/schema";
import { fileId } from "@repoatlas/schema";
import type { RustModDecl } from "../extract/tree-facts.ts";
import type { CargoCrate } from "../prepare/cargo.ts";
import { compareText } from "./rust-names.ts";

export interface ModuleNode {
  /** Unique key: `crateRoot|mod1::mod2` or `file|...` for orphan files. */
  key: string;
  crateIdent: string;
  crateRootFile: string;
  file: string;
  /** Inline module prefix within `file` (empty for file-root modules). */
  modPath: string[];
  parent: ModuleNode | undefined;
  children: Map<string, ModuleNode>;
}

export interface ModuleTreeResult {
  /** Keyed by `${file}|${modPath.join("::")}`. */
  byFileAndMod: Map<string, ModuleNode>;
  /** Crate identName -> root ModuleNode. */
  cratesByIdent: Map<string, ModuleNode>;
  /** Exact `mod foo;` import edges (`declaringFile -> targetFile`). */
  modEdges: GraphEdge[];
}

function dirOf(p: string): string {
  const idx = p.lastIndexOf("/");
  return idx < 0 ? "" : p.slice(0, idx);
}

function baseName(p: string): string {
  const idx = p.lastIndexOf("/");
  return idx < 0 ? p : p.slice(idx + 1);
}

function joinPath(dir: string, rel: string): string {
  const clean = rel.replaceAll("\\", "/").replace(/^\.\//, "");
  return dir === "" ? clean : `${dir}/${clean}`;
}

export function fileModKey(file: string, modPath: readonly string[]): string {
  return `${file}|${modPath.join("::")}`;
}

function readModDecls(ex: FileExtraction): RustModDecl[] {
  const raw = ex.meta?.["rust.mods"];
  if (!Array.isArray(raw)) return [];
  const out: RustModDecl[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.name !== "string" || typeof r.line !== "number") continue;
    out.push({
      name: r.name,
      line: r.line,
      isInline: r.isInline === true,
      pathAttr: typeof r.pathAttr === "string" ? r.pathAttr : undefined,
      modPath: Array.isArray(r.modPath)
        ? r.modPath.filter((x): x is string => typeof x === "string")
        : [],
    });
  }
  return out;
}

function resolveChildModFile(
  declaringFile: string,
  decl: RustModDecl,
  existingFiles: ReadonlySet<string>,
): string | undefined {
  const dir = dirOf(declaringFile);
  if (decl.pathAttr !== undefined) {
    const explicit = joinPath(dir, decl.pathAttr);
    if (existingFiles.has(explicit)) return explicit;
  }
  const base = baseName(declaringFile);
  const stem = base.endsWith(".rs") ? base.slice(0, -3) : base;
  const isModRoot = base === "lib.rs" || base === "main.rs" || base === "mod.rs";

  const subDir =
    decl.modPath.length > 0
      ? joinPath(dir, decl.modPath.join("/"))
      : isModRoot
        ? dir
        : joinPath(dir, stem);

  const candidates = [joinPath(subDir, `${decl.name}.rs`), joinPath(subDir, `${decl.name}/mod.rs`)];
  if (!isModRoot && decl.modPath.length === 0) {
    candidates.push(joinPath(dir, `${decl.name}.rs`));
  }
  for (const c of candidates) {
    if (existingFiles.has(c)) return c;
  }
  return undefined;
}

function findCrateRootFiles(
  crates: readonly CargoCrate[],
  existingFiles: ReadonlySet<string>,
): Array<{ crateIdent: string; rootFile: string }> {
  const roots: Array<{ crateIdent: string; rootFile: string }> = [];
  const seen = new Set<string>();
  const add = (crateIdent: string, p: string): void => {
    if (!seen.has(p) && existingFiles.has(p)) {
      seen.add(p);
      roots.push({ crateIdent, rootFile: p });
    }
  };

  for (const c of crates) {
    if (c.libPath !== undefined) add(c.identName, c.libPath);
    else add(c.identName, joinPath(c.rootDir, "src/lib.rs"));
    for (const b of c.binPaths) add(c.identName, b);
    add(c.identName, joinPath(c.rootDir, "src/main.rs"));
  }

  // Fallback when no Cargo.toml exists
  for (const fallback of ["src/lib.rs", "src/main.rs", "lib.rs", "main.rs"]) {
    if (roots.length === 0 || !seen.has(fallback)) {
      if (crates.length === 0 && existingFiles.has(fallback)) {
        add("crate", fallback);
      }
    }
  }
  return roots;
}

export function buildModuleTree(
  extractions: readonly FileExtraction[],
  crates: readonly CargoCrate[],
): ModuleTreeResult {
  const byFile = new Map<string, FileExtraction>();
  const existingFiles = new Set<string>();
  for (const ex of extractions) {
    byFile.set(ex.file, ex);
    existingFiles.add(ex.file);
  }

  const byFileAndMod = new Map<string, ModuleNode>();
  const cratesByIdent = new Map<string, ModuleNode>();
  const modEdges: GraphEdge[] = [];

  const populateMods = (
    node: ModuleNode,
    decls: readonly RustModDecl[],
    visitedFiles: Set<string>,
  ): void => {
    for (const decl of decls) {
      if (decl.modPath.join("::") !== node.modPath.join("::")) continue;
      if (decl.isInline) {
        const inlinePath = [...node.modPath, decl.name];
        const child: ModuleNode = {
          key: `${node.key}::${decl.name}`,
          crateIdent: node.crateIdent,
          crateRootFile: node.crateRootFile,
          file: node.file,
          modPath: inlinePath,
          parent: node,
          children: new Map(),
        };
        node.children.set(decl.name, child);
        byFileAndMod.set(fileModKey(node.file, inlinePath), child);
        populateMods(child, decls, visitedFiles);
      } else {
        const targetFile = resolveChildModFile(node.file, decl, existingFiles);
        if (targetFile === undefined) continue;
        modEdges.push({
          src: fileId(node.file),
          dst: fileId(targetFile),
          kind: "imports",
          confidence: "exact",
          line: decl.line,
        });
        if (visitedFiles.has(targetFile)) continue;
        visitedFiles.add(targetFile);
        const child: ModuleNode = {
          key: `${node.key}::${decl.name}`,
          crateIdent: node.crateIdent,
          crateRootFile: node.crateRootFile,
          file: targetFile,
          modPath: [],
          parent: node,
          children: new Map(),
        };
        node.children.set(decl.name, child);
        byFileAndMod.set(fileModKey(targetFile, []), child);
        const targetEx = byFile.get(targetFile);
        if (targetEx !== undefined) {
          populateMods(child, readModDecls(targetEx), visitedFiles);
        }
      }
    }
  };

  for (const { crateIdent, rootFile } of findCrateRootFiles(crates, existingFiles)) {
    const rootNode: ModuleNode = {
      key: crateIdent,
      crateIdent,
      crateRootFile: rootFile,
      file: rootFile,
      modPath: [],
      parent: undefined,
      children: new Map(),
    };
    if (!cratesByIdent.has(crateIdent)) cratesByIdent.set(crateIdent, rootNode);
    if (!byFileAndMod.has(fileModKey(rootFile, []))) {
      byFileAndMod.set(fileModKey(rootFile, []), rootNode);
    }
    const ex = byFile.get(rootFile);
    if (ex !== undefined) {
      populateMods(rootNode, readModDecls(ex), new Set([rootFile]));
    }
  }

  // Ensure orphan files (e.g. integration tests in tests/*.rs) still have a ModuleNode.
  for (const ex of [...extractions].sort((a, b) => compareText(a.file, b.file))) {
    if (!byFileAndMod.has(fileModKey(ex.file, []))) {
      const nearestCrate =
        crates.find((c) => c.rootDir === "" || ex.file.startsWith(`${c.rootDir}/`))?.identName ??
        crates[0]?.identName ??
        "crate";
      const rootRef = cratesByIdent.get(nearestCrate);
      const orphan: ModuleNode = {
        key: ex.file,
        crateIdent: nearestCrate,
        crateRootFile: rootRef?.crateRootFile ?? ex.file,
        file: ex.file,
        modPath: [],
        parent: undefined,
        children: new Map(),
      };
      byFileAndMod.set(fileModKey(ex.file, []), orphan);
      populateMods(orphan, readModDecls(ex), new Set([ex.file]));
    }
  }

  return { byFileAndMod, cratesByIdent, modEdges };
}
