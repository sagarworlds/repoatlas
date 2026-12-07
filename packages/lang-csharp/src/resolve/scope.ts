import type { SymbolIndex } from "@repoatlas/plugin-api";
import type { FileExtraction } from "@repoatlas/schema";
import type { CsUsingFact } from "../extract/definition-facts.ts";
import { compareText, externalKeyFor, namespacePartOf } from "./csharp-names.ts";
import { type CSharpModel, partialPeers, selectTypesForFqn, type TypeInfo } from "./model.ts";

export interface ResolveState {
  model: CSharpModel;
  index: SymbolIndex;
  packageIds: readonly string[];
  superTypes: Map<string, string[]>;
  namespaceNames: readonly string[];
  globalUsings: readonly CsUsingFact[];
  scopes: Map<string, FileScope>;
}

export type TypeResult =
  | { kind: "types"; types: TypeInfo[] }
  | { kind: "external"; key: string }
  | { kind: "unknown" };

export const UNKNOWN_TYPE: TypeResult = { kind: "unknown" };

export type ImportTarget =
  | { kind: "file"; file: string }
  | { kind: "external"; key: string; namespaceName: string }
  | { kind: "internal-namespace"; namespaceName: string }
  | { kind: "unresolved" };

export interface ImportOutcome {
  line: number;
  specifier: string;
  alias?: string;
  target: ImportTarget;
}

export type AliasBinding =
  | { kind: "types"; types: TypeInfo[] }
  | { kind: "namespace"; ns: string }
  | { kind: "external"; key: string };

export interface StaticUsingEntry {
  line: number;
  types: TypeInfo[];
}

export interface FileScope {
  file: string;
  primaryNamespace: string;
  aliases: Map<string, { line: number; binding: AliasBinding }>;
  /** Imported internal namespaces (from `using X.Y;` and `global using X.Y;`). */
  importedNamespaces: Array<{ line: number; ns: string; scopeNamespace?: string }>;
  /** Classes whose static members are imported (`using static X.Y.Z;`). */
  staticUsings: StaticUsingEntry[];
  hasExternalUsing: boolean;
  hasExternalStaticUsing: boolean;
  /** Files brought in by namespace/wildcard usings and actually referenced. */
  wildcardUses: Map<string, number>;
  outcomes: ImportOutcome[];
}

export function supersOf(state: ResolveState, cls: TypeInfo): TypeInfo[] {
  const result: TypeInfo[] = [];
  const seen = new Set<string>();
  for (const part of partialPeers(state.model, cls)) {
    for (const id of state.superTypes.get(part.id) ?? []) {
      const found = state.model.byId.get(id);
      if (found !== undefined && !seen.has(found.id)) {
        seen.add(found.id);
        result.push(found);
      }
    }
  }
  return result;
}

/** All partial parts of `cls`, then all partial parts of its super types depth-first. */
export function hierarchyOf(state: ResolveState, cls: TypeInfo): TypeInfo[] {
  const order: TypeInfo[] = [];
  const seen = new Set<string>();
  const visit = (c: TypeInfo, depth: number): void => {
    if (seen.has(c.id) || depth > 32) return;
    for (const part of partialPeers(state.model, c)) {
      if (seen.has(part.id)) continue;
      seen.add(part.id);
      order.push(part);
    }
    for (const s of supersOf(state, c)) visit(s, depth + 1);
  };
  visit(cls, 0);
  return order;
}

export function hasNamespaceOrSubNamespace(state: ResolveState, ns: string): boolean {
  if (ns === "") return true;
  if (state.model.namespaces.has(ns)) return true;
  const prefix = `${ns}.`;
  return state.namespaceNames.some((n) => n.startsWith(prefix));
}

function findNested(
  state: ResolveState,
  cls: TypeInfo,
  name: string,
  fromFile: string,
): TypeInfo[] {
  for (const c of hierarchyOf(state, cls)) {
    const hit = c.nested.get(name);
    if (hit !== undefined && hit.length > 0) {
      return selectTypesForFqn(hit, fromFile);
    }
  }
  return [];
}

function recordWildcardUse(scope: FileScope, types: readonly TypeInfo[], line: number): void {
  for (const t of types) {
    if (t.file === scope.file) continue;
    const prev = scope.wildcardUses.get(t.file);
    if (prev === undefined || line < prev) scope.wildcardUses.set(t.file, line);
  }
}

function lookupFqn(state: ResolveState, fqn: string, fromFile: string): TypeInfo[] | undefined {
  const hit = state.model.byFqn.get(fqn);
  return hit === undefined || hit.length === 0 ? undefined : selectTypesForFqn(hit, fromFile);
}

function typeOrExternal(state: ResolveState, fqn: string, fromFile: string): TypeResult {
  const types = lookupFqn(state, fqn, fromFile);
  if (types !== undefined) return { kind: "types", types };
  const ns = namespacePartOf(fqn);
  if (ns === "" || hasNamespaceOrSubNamespace(state, ns)) return UNKNOWN_TYPE;
  const key = externalKeyFor(ns, state.packageIds);
  return key === undefined ? UNKNOWN_TYPE : { kind: "external", key };
}

function readUsingsFromMeta(extraction: FileExtraction): CsUsingFact[] {
  const raw = extraction.meta?.["cs.usings"];
  if (!Array.isArray(raw)) return [];
  const out: CsUsingFact[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.target !== "string" || typeof rec.line !== "number") continue;
    out.push({
      line: rec.line,
      target: rec.target,
      alias: typeof rec.alias === "string" ? rec.alias : undefined,
      isStatic: rec.isStatic === true,
      isGlobal: rec.isGlobal === true,
      scopeNamespace: typeof rec.scopeNamespace === "string" ? rec.scopeNamespace : undefined,
    });
  }
  return out;
}

export function collectGlobalUsings(extractions: readonly FileExtraction[]): CsUsingFact[] {
  const globals: CsUsingFact[] = [];
  for (const ex of extractions) {
    for (const u of readUsingsFromMeta(ex)) {
      if (u.isGlobal) globals.push(u);
    }
  }
  return globals;
}

export function buildFileScope(state: ResolveState, extraction: FileExtraction): FileScope {
  const fileNs = Array.isArray(extraction.meta?.["cs.namespaces"])
    ? (extraction.meta["cs.namespaces"].find((x): x is string => typeof x === "string") ?? "")
    : "";
  const scope: FileScope = {
    file: extraction.file,
    primaryNamespace: fileNs,
    aliases: new Map(),
    importedNamespaces: [],
    staticUsings: [],
    hasExternalUsing: false,
    hasExternalStaticUsing: false,
    wildcardUses: new Map(),
    outcomes: [],
  };

  const fileUsings = readUsingsFromMeta(extraction);
  const processUsing = (u: CsUsingFact, isFromThisFile: boolean): void => {
    const target = u.target;
    if (u.alias !== undefined) {
      const fqnHit = lookupFqn(state, target, extraction.file);
      if (fqnHit !== undefined) {
        scope.aliases.set(u.alias, { line: u.line, binding: { kind: "types", types: fqnHit } });
        if (isFromThisFile && fqnHit[0] !== undefined) {
          scope.outcomes.push({
            line: u.line,
            specifier: target,
            alias: u.alias,
            target: { kind: "file", file: fqnHit[0].file },
          });
        }
        return;
      }
      if (hasNamespaceOrSubNamespace(state, target)) {
        scope.aliases.set(u.alias, { line: u.line, binding: { kind: "namespace", ns: target } });
        if (isFromThisFile) {
          scope.outcomes.push({
            line: u.line,
            specifier: target,
            alias: u.alias,
            target: { kind: "internal-namespace", namespaceName: target },
          });
        }
        return;
      }
      const key = externalKeyFor(target, state.packageIds);
      if (key !== undefined) {
        scope.aliases.set(u.alias, { line: u.line, binding: { kind: "external", key } });
        if (isFromThisFile) {
          scope.outcomes.push({
            line: u.line,
            specifier: target,
            alias: u.alias,
            target: { kind: "external", key, namespaceName: target },
          });
        }
      }
      return;
    }

    if (u.isStatic) {
      const fqnHit = lookupFqn(state, target, extraction.file);
      if (fqnHit !== undefined) {
        scope.staticUsings.push({ line: u.line, types: fqnHit });
        if (isFromThisFile && fqnHit[0] !== undefined) {
          scope.outcomes.push({
            line: u.line,
            specifier: target,
            target: { kind: "file", file: fqnHit[0].file },
          });
        }
        return;
      }
      const ns = namespacePartOf(target);
      if (ns !== "" && !hasNamespaceOrSubNamespace(state, ns)) {
        const key = externalKeyFor(ns, state.packageIds);
        scope.hasExternalStaticUsing = true;
        if (isFromThisFile && key !== undefined) {
          scope.outcomes.push({
            line: u.line,
            specifier: target,
            target: { kind: "external", key, namespaceName: ns },
          });
        }
      }
      return;
    }

    // Namespace `using X.Y;`
    if (hasNamespaceOrSubNamespace(state, target)) {
      scope.importedNamespaces.push({
        line: u.line,
        ns: target,
        scopeNamespace: u.scopeNamespace,
      });
      if (isFromThisFile) {
        scope.outcomes.push({
          line: u.line,
          specifier: target,
          target: { kind: "internal-namespace", namespaceName: target },
        });
      }
      return;
    }
    const key = externalKeyFor(target, state.packageIds);
    scope.hasExternalUsing = true;
    if (isFromThisFile && key !== undefined) {
      scope.outcomes.push({
        line: u.line,
        specifier: target,
        target: { kind: "external", key, namespaceName: target },
      });
    } else if (isFromThisFile) {
      scope.outcomes.push({ line: u.line, specifier: target, target: { kind: "unresolved" } });
    }
  };

  for (const u of fileUsings) processUsing(u, true);
  for (const u of state.globalUsings) processUsing(u, false);
  return scope;
}

function namespacePrefixesDesc(ns: string): string[] {
  const out: string[] = [];
  let cur = ns;
  while (cur !== "") {
    out.push(cur);
    const dot = cur.lastIndexOf(".");
    cur = dot < 0 ? "" : cur.slice(0, dot);
  }
  out.push("");
  return out;
}

function lookupInNamespace(
  state: ResolveState,
  ns: string,
  segments: readonly string[],
  fromFile: string,
): TypeInfo[] | undefined {
  const first = segments[0];
  if (first === undefined) return undefined;
  const top = state.model.byNamespace.get(ns)?.get(first);
  if (top === undefined || top.length === 0) return undefined;
  let current = selectTypesForFqn(top, fromFile);
  for (const seg of segments.slice(1)) {
    const head = current[0];
    if (head === undefined) return undefined;
    const next = findNested(state, head, seg, fromFile);
    if (next.length === 0) return undefined;
    current = next;
  }
  return current;
}

/**
 * Resolves a C# type name (`User`, `Outer.Inner`, `Models.User`, `App.Models.User`, `Alias`).
 */
export function lookupTypeName(
  state: ResolveState,
  scope: FileScope,
  enclosingTypes: readonly TypeInfo[],
  enclosingNamespace: string,
  rawText: string,
): TypeResult {
  const text = rawText.startsWith("global::") ? rawText.slice("global::".length) : rawText;
  if (text === "") return UNKNOWN_TYPE;
  const segments = text.split(".");
  const first = segments[0];
  if (first === undefined) return UNKNOWN_TYPE;

  // 1. Nested types of enclosing types (and their partial parts + base types)
  if (segments.length === 1) {
    for (const cls of enclosingTypes) {
      const hit = findNested(state, cls, first, scope.file);
      if (hit.length > 0) return { kind: "types", types: hit };
    }
  } else {
    for (const cls of enclosingTypes) {
      let cur = findNested(state, cls, first, scope.file);
      if (cur.length === 0 && cls.name === first) cur = partialPeers(state.model, cls);
      for (const seg of segments.slice(1)) {
        const head = cur[0];
        if (head === undefined) {
          cur = [];
          break;
        }
        cur = findNested(state, head, seg, scope.file);
      }
      if (cur.length > 0) return { kind: "types", types: cur };
    }
  }

  // 2. Alias bindings (`using Alias = ...`)
  const aliasEntry = scope.aliases.get(first);
  if (aliasEntry !== undefined) {
    const { binding, line } = aliasEntry;
    if (binding.kind === "external") return { kind: "external", key: binding.key };
    if (binding.kind === "namespace") {
      const hit = lookupInNamespace(state, binding.ns, segments.slice(1), scope.file);
      if (hit !== undefined) {
        recordWildcardUse(scope, hit, line);
        return { kind: "types", types: hit };
      }
      return typeOrExternal(state, `${binding.ns}.${segments.slice(1).join(".")}`, scope.file);
    }
    let cur = binding.types;
    for (const seg of segments.slice(1)) {
      const head = cur[0];
      if (head === undefined) return UNKNOWN_TYPE;
      cur = findNested(state, head, seg, scope.file);
      if (cur.length === 0) return UNKNOWN_TYPE;
    }
    return { kind: "types", types: cur };
  }

  // 3. Enclosing namespace chain (innermost to outermost, down to global "")
  for (const ns of namespacePrefixesDesc(enclosingNamespace)) {
    const hit = lookupInNamespace(state, ns, segments, scope.file);
    if (hit !== undefined) return { kind: "types", types: hit };
  }

  // 4. Imported namespaces (`using X.Y;` + `global using X.Y;`)
  for (const imp of scope.importedNamespaces) {
    if (
      imp.scopeNamespace !== undefined &&
      enclosingNamespace !== imp.scopeNamespace &&
      !enclosingNamespace.startsWith(`${imp.scopeNamespace}.`)
    ) {
      continue;
    }
    const hit = lookupInNamespace(state, imp.ns, segments, scope.file);
    if (hit !== undefined) {
      recordWildcardUse(scope, hit, imp.line);
      return { kind: "types", types: hit };
    }
  }

  // 5. Fully-qualified lookup (or external if namespace prefix is outside repo)
  if (segments.length >= 2) {
    return typeOrExternal(state, text, scope.file);
  }

  // Check if any namespace or sorted fallback exists
  void compareText;
  return UNKNOWN_TYPE;
}
