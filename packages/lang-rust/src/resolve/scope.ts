import type { SymbolIndex } from "@repoatlas/plugin-api";
import type { FileExtraction, GraphEdge, GraphNode } from "@repoatlas/schema";
import { externalId, fileId } from "@repoatlas/schema";
import type { RustUseFact } from "../extract/tree-facts.ts";
import type { CargoDependency } from "../prepare/cargo.ts";
import type { RustFnInfo, RustModel, RustTypeInfo } from "./model.ts";
import { fileModKey, type ModuleNode, type ModuleTreeResult } from "./modules.ts";
import { compareText, externalKeyForCrate } from "./rust-names.ts";

export type RustItem = RustTypeInfo | RustFnInfo;

export type ResolvedBinding =
  | { kind: "item"; item: RustItem }
  | { kind: "module"; mod: ModuleNode }
  | { kind: "external"; key: string };

export interface ModScope {
  mod: ModuleNode;
  bindings: Map<string, { line: number; target: ResolvedBinding }>;
  hasExternalGlob: boolean;
  externalImports: Array<{ line: number; key: string; specifier: string }>;
  internalImports: Array<{ line: number; dstFile: string; name?: string }>;
}

export interface ResolveState {
  model: RustModel;
  index: SymbolIndex;
  tree: ModuleTreeResult;
  dependencies: ReadonlyMap<string, CargoDependency>;
  scopes: Map<string, ModScope>; // keyed by fileModKey(file, modPath)
  superTraits: Map<string, string[]>; // traitId -> parent traitIds
  implOwners: Map<string, RustTypeInfo>; // implKey -> target TypeInfo
}

function readUses(ex: FileExtraction): RustUseFact[] {
  const raw = ex.meta?.["rust.uses"];
  if (!Array.isArray(raw)) return [];
  const out: RustUseFact[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    if (!Array.isArray(r.path) || typeof r.line !== "number") continue;
    out.push({
      line: r.line,
      path: r.path.filter((x): x is string => typeof x === "string"),
      alias: typeof r.alias === "string" ? r.alias : undefined,
      isWildcard: r.isWildcard === true,
      isPub: r.isPub === true,
      modPath: Array.isArray(r.modPath)
        ? r.modPath.filter((x): x is string => typeof x === "string")
        : [],
    });
  }
  return out;
}

function crateRootOf(tree: ModuleTreeResult, fromMod: ModuleNode): ModuleNode {
  return tree.cratesByIdent.get(fromMod.crateIdent) ?? fromMod;
}

function itemInModule(model: RustModel, mod: ModuleNode, name: string): RustItem | undefined {
  return model.itemsByModule.get(fileModKey(mod.file, mod.modPath))?.get(name);
}

/** Walks a Rust path (`crate::models::User`, `super::helper`, `serde::Serialize`) from `fromMod`. */
export function resolveRustPath(
  state: ResolveState,
  fromMod: ModuleNode,
  segments: readonly string[],
  visitedUses: Set<string> = new Set(),
): ResolvedBinding | undefined {
  if (segments.length === 0) return undefined;
  const first = segments[0] as string;

  let curMod: ModuleNode | undefined;
  let restStart = 1;

  if (first === "crate") {
    curMod = crateRootOf(state.tree, fromMod);
  } else if (first === "self") {
    curMod = fromMod;
  } else if (first === "super") {
    curMod = fromMod.parent;
    while (restStart < segments.length && segments[restStart] === "super") {
      curMod = curMod?.parent;
      restStart++;
    }
  } else if (fromMod.children.has(first)) {
    curMod = fromMod.children.get(first);
  } else if (state.tree.cratesByIdent.has(first)) {
    curMod = state.tree.cratesByIdent.get(first);
  } else {
    // Check own items or already-bound names in scope
    const own = itemInModule(state.model, fromMod, first);
    if (own !== undefined && (segments.length === 1 || "methods" in own)) {
      return { kind: "item", item: own };
    }
    const scope = state.scopes.get(fileModKey(fromMod.file, fromMod.modPath));
    const bound = scope?.bindings.get(first)?.target;
    if (bound !== undefined) {
      if (segments.length === 1) return bound;
      if (bound.kind === "external") return bound;
      if (bound.kind === "module") {
        curMod = bound.mod;
      } else {
        return { kind: "item", item: bound.item };
      }
    }
  }

  if (curMod === undefined) {
    // External crate if not a local module/item
    if (first === "crate" || first === "self" || first === "super") return undefined;
    const ext = externalKeyForCrate(first, state.dependencies);
    return ext === undefined ? undefined : { kind: "external", key: ext };
  }

  let activeMod: ModuleNode = curMod;
  for (let i = restStart; i < segments.length; i++) {
    const seg = segments[i] as string;
    const child: ModuleNode | undefined = activeMod.children.get(seg);
    if (child !== undefined) {
      activeMod = child;
      continue;
    }
    const item = itemInModule(state.model, activeMod, seg);
    if (item !== undefined) {
      return { kind: "item", item };
    }
    // Check pub-reexport / binding inside `activeMod` (1 hop, cycle-safe)
    const targetScope = state.scopes.get(fileModKey(activeMod.file, activeMod.modPath));
    const visitKey = `${activeMod.key}|${seg}`;
    if (targetScope !== undefined && !visitedUses.has(visitKey)) {
      visitedUses.add(visitKey);
      const reexport = targetScope.bindings.get(seg)?.target;
      if (reexport !== undefined) {
        if (i === segments.length - 1) return reexport;
        if (reexport.kind === "module") {
          activeMod = reexport.mod;
          continue;
        }
        return reexport;
      }
    }
    return undefined;
  }

  return { kind: "module", mod: activeMod };
}

export function buildAllScopes(state: ResolveState, extractions: readonly FileExtraction[]): void {
  // Initialize ModScope for every ModuleNode
  for (const mod of state.tree.byFileAndMod.values()) {
    state.scopes.set(fileModKey(mod.file, mod.modPath), {
      mod,
      bindings: new Map(),
      hasExternalGlob: false,
      externalImports: [],
      internalImports: [],
    });
  }

  // Two passes so `pub use` re-exports across modules resolve cleanly
  for (let pass = 0; pass < 2; pass++) {
    for (const ex of extractions) {
      const uses = readUses(ex);
      for (const u of uses) {
        const key = fileModKey(ex.file, u.modPath);
        const scope = state.scopes.get(key);
        if (scope === undefined || u.path.length === 0) continue;

        const target = resolveRustPath(state, scope.mod, u.path);
        if (target === undefined) continue;

        if (u.isWildcard) {
          if (target.kind === "external") {
            scope.hasExternalGlob = true;
            if (pass === 1) {
              scope.externalImports.push({
                line: u.line,
                key: target.key,
                specifier: u.path.join("::"),
              });
            }
          } else if (target.kind === "module") {
            const targetItems = state.model.itemsByModule.get(
              fileModKey(target.mod.file, target.mod.modPath),
            );
            if (targetItems !== undefined) {
              for (const [name, item] of targetItems) {
                scope.bindings.set(name, { line: u.line, target: { kind: "item", item } });
              }
            }
            if (pass === 1 && target.mod.file !== ex.file) {
              scope.internalImports.push({ line: u.line, dstFile: target.mod.file });
            }
          }
          continue;
        }

        const localName = u.alias ?? u.path[u.path.length - 1] ?? "";
        if (localName !== "") {
          scope.bindings.set(localName, { line: u.line, target });
        }

        if (pass === 1) {
          if (target.kind === "external") {
            scope.externalImports.push({
              line: u.line,
              key: target.key,
              specifier: u.path.join("::"),
            });
          } else if (target.kind === "module" && target.mod.file !== ex.file) {
            scope.internalImports.push({ line: u.line, dstFile: target.mod.file });
          } else if (target.kind === "item" && target.item.file !== ex.file) {
            scope.internalImports.push({
              line: u.line,
              dstFile: target.item.file,
              name: target.item.name,
            });
          }
        }
      }
    }
  }
}

export function buildImportEdges(
  state: ResolveState,
  modEdges: readonly GraphEdge[],
): { imports: GraphEdge[]; externals: GraphNode[] } {
  const byKey = new Map<
    string,
    { src: string; dst: string; line: number; packages: Set<string>; names: Set<string> }
  >();

  const add = (src: string, dst: string, line: number, pkg?: string, name?: string): void => {
    if (src === dst) return;
    const k = `${src}\u0000${dst}`;
    let acc = byKey.get(k);
    if (acc === undefined) {
      acc = { src, dst, line, packages: new Set(), names: new Set() };
      byKey.set(k, acc);
    } else {
      acc.line = Math.min(acc.line, line);
    }
    if (pkg !== undefined && pkg !== "") acc.packages.add(pkg);
    if (name !== undefined && name !== "") acc.names.add(name);
  };

  for (const e of modEdges) {
    add(e.src, e.dst, e.line ?? 1);
  }
  for (const scope of state.scopes.values()) {
    const src = fileId(scope.mod.file);
    for (const imp of scope.internalImports) {
      add(src, fileId(imp.dstFile), imp.line, undefined, imp.name);
    }
    for (const ext of scope.externalImports) {
      add(src, externalId("crates", ext.key), ext.line, ext.specifier);
    }
  }

  const imports: GraphEdge[] = [...byKey.values()]
    .map((acc) => {
      const edge: GraphEdge = {
        src: acc.src,
        dst: acc.dst,
        kind: "imports",
        confidence: acc.dst.startsWith("ext:") ? "inferred" : "exact",
        line: acc.line,
      };
      if (acc.packages.size > 0 || acc.names.size > 0) {
        edge.meta = {};
        if (acc.packages.size > 0) {
          const pkgs = [...acc.packages].sort(compareText);
          edge.meta.package = pkgs[0];
          edge.meta.packages = pkgs;
        }
        if (acc.names.size > 0) edge.meta.importedNames = [...acc.names].sort(compareText);
      }
      return edge;
    })
    .sort((a, b) => compareText(a.src, b.src) || compareText(a.dst, b.dst));

  const extIds = [...new Set(imports.filter((e) => e.dst.startsWith("ext:")).map((e) => e.dst))];
  const externals: GraphNode[] = extIds.sort(compareText).map((id) => ({
    id,
    kind: "external",
    name: id.slice("ext:crates:".length),
    meta: { ecosystem: "crates" },
  }));

  return { imports, externals };
}
