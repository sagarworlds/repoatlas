import type { SymbolIndex } from "@repoatlas/plugin-api";
import type { FileExtraction, GraphEdge, GraphNode } from "@repoatlas/schema";
import { externalId, fileId } from "@repoatlas/schema";
import type { PhpUseFact } from "../extract/tree-facts.ts";
import type { Psr4Mapping } from "../prepare/composer.ts";
import { type PhpFnInfo, type PhpModel, type PhpTypeInfo, psr4FileForFqn } from "./model.ts";
import { compareText, externalKeyForPhp, PHP_BUILTIN_CLASSES } from "./php-names.ts";

export interface ResolveState {
  model: PhpModel;
  index: SymbolIndex;
  psr4: readonly Psr4Mapping[];
  requirePackages: readonly string[];
  superTypes: Map<string, string[]>;
  scopes: Map<string, FileScope>;
}

export type TypeResult =
  | { kind: "type"; cls: PhpTypeInfo }
  | { kind: "external"; key: string }
  | { kind: "unknown" };

export interface ImportOutcome {
  line: number;
  specifier: string;
  alias?: string;
  target:
    | { kind: "file"; file: string }
    | { kind: "external"; key: string; specifier: string }
    | { kind: "unresolved" };
}

export interface FileScope {
  file: string;
  primaryNamespace: string;
  aliases: Map<string, { line: number; target: TypeResult | { kind: "namespace"; ns: string } }>;
  fnAliases: Map<string, PhpFnInfo | { external: string }>;
  sameNsUses: Map<string, number>;
  hasExternalUse: boolean;
  outcomes: ImportOutcome[];
}

export function supersOf(state: ResolveState, cls: PhpTypeInfo): PhpTypeInfo[] {
  const out: PhpTypeInfo[] = [];
  for (const id of state.superTypes.get(cls.id) ?? []) {
    const found = state.model.byId.get(id);
    if (found !== undefined) out.push(found);
  }
  return out;
}

export function hierarchyOf(state: ResolveState, cls: PhpTypeInfo): PhpTypeInfo[] {
  const order: PhpTypeInfo[] = [];
  const seen = new Set<string>();
  const visit = (c: PhpTypeInfo, depth: number): void => {
    if (seen.has(c.id) || depth > 32) return;
    seen.add(c.id);
    order.push(c);
    for (const s of supersOf(state, c)) visit(s, depth + 1);
  };
  visit(cls, 0);
  return order;
}

function readUses(ex: FileExtraction): PhpUseFact[] {
  const raw = ex.meta?.["php.uses"];
  if (!Array.isArray(raw)) return [];
  const out: PhpUseFact[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.target !== "string" || typeof r.line !== "number") continue;
    out.push({
      line: r.line,
      target: r.target,
      alias: typeof r.alias === "string" ? r.alias : undefined,
      kind: r.kind === "function" || r.kind === "const" ? r.kind : "class",
      namespace: typeof r.namespace === "string" ? r.namespace : "",
    });
  }
  return out;
}

function hasNamespaceOrPrefix(model: PhpModel, ns: string): boolean {
  if (model.namespaces.has(ns)) return true;
  const prefix = `${ns}\\`;
  for (const n of model.namespaces) {
    if (n.startsWith(prefix)) return true;
  }
  return false;
}

export function buildFileScope(state: ResolveState, extraction: FileExtraction): FileScope {
  const nsList = Array.isArray(extraction.meta?.["php.namespaces"])
    ? extraction.meta["php.namespaces"].filter((x): x is string => typeof x === "string")
    : [];
  const primaryNs = nsList[0] ?? "";
  const scope: FileScope = {
    file: extraction.file,
    primaryNamespace: primaryNs,
    aliases: new Map(),
    fnAliases: new Map(),
    sameNsUses: new Map(),
    hasExternalUse: false,
    outcomes: [],
  };

  for (const u of readUses(extraction)) {
    const localName = u.alias ?? u.target.slice(u.target.lastIndexOf("\\") + 1);
    if (u.kind === "function") {
      const fn = state.model.fnsByFqn.get(u.target);
      if (fn !== undefined) {
        scope.fnAliases.set(localName, fn);
        scope.outcomes.push({
          line: u.line,
          specifier: u.target,
          alias: u.alias,
          target: { kind: "file", file: fn.file },
        });
      } else {
        const key = externalKeyForPhp(u.target, state.requirePackages);
        if (key !== undefined) {
          scope.fnAliases.set(localName, { external: key });
          scope.outcomes.push({
            line: u.line,
            specifier: u.target,
            alias: u.alias,
            target: { kind: "external", key, specifier: u.target },
          });
        }
      }
      continue;
    }

    if (u.kind === "const") continue;

    const cls = state.model.byFqn.get(u.target);
    if (cls !== undefined) {
      scope.aliases.set(localName, { line: u.line, target: { kind: "type", cls } });
      scope.outcomes.push({
        line: u.line,
        specifier: u.target,
        alias: u.alias,
        target: { kind: "file", file: cls.file },
      });
      continue;
    }

    const psr4File = psr4FileForFqn(u.target, state.psr4, state.model.existingFiles);
    if (psr4File !== undefined) {
      scope.outcomes.push({
        line: u.line,
        specifier: u.target,
        alias: u.alias,
        target: { kind: "file", file: psr4File },
      });
      continue;
    }

    if (hasNamespaceOrPrefix(state.model, u.target)) {
      scope.aliases.set(localName, { line: u.line, target: { kind: "namespace", ns: u.target } });
      continue;
    }

    const key = externalKeyForPhp(u.target, state.requirePackages);
    scope.hasExternalUse = true;
    if (key !== undefined) {
      scope.aliases.set(localName, { line: u.line, target: { kind: "external", key } });
      scope.outcomes.push({
        line: u.line,
        specifier: u.target,
        alias: u.alias,
        target: { kind: "external", key, specifier: u.target },
      });
    } else {
      scope.outcomes.push({ line: u.line, specifier: u.target, target: { kind: "unresolved" } });
    }
  }

  return scope;
}

export function lookupPhpType(
  state: ResolveState,
  scope: FileScope,
  ns: string,
  rawText: string,
): TypeResult {
  const isAbsolute = rawText.startsWith("\\");
  const clean = rawText.replace(/^\\+/, "").replace(/\s+/g, "");
  if (clean === "") return { kind: "unknown" };

  if (isAbsolute) {
    const direct = state.model.byFqn.get(clean);
    if (direct !== undefined) return { kind: "type", cls: direct };
    if (PHP_BUILTIN_CLASSES.has(clean)) return { kind: "external", key: "php" };
    const key = externalKeyForPhp(clean, state.requirePackages);
    return key === undefined ? { kind: "unknown" } : { kind: "external", key };
  }

  const segs = clean.split("\\");
  const first = segs[0] ?? "";
  const alias = scope.aliases.get(first);
  if (alias !== undefined) {
    if (alias.target.kind === "external") return alias.target;
    if (alias.target.kind === "type" && segs.length === 1) return alias.target;
    if (alias.target.kind === "namespace") {
      const fqn = `${alias.target.ns}\\${segs.slice(1).join("\\")}`;
      const hit = state.model.byFqn.get(fqn);
      if (hit !== undefined) return { kind: "type", cls: hit };
    }
  }

  // Current namespace
  const relFqn = ns === "" ? clean : `${ns}\\${clean}`;
  const inNs = state.model.byFqn.get(relFqn);
  if (inNs !== undefined) {
    if (inNs.file !== scope.file && !scope.sameNsUses.has(inNs.file)) {
      scope.sameNsUses.set(inNs.file, 1);
    }
    return { kind: "type", cls: inNs };
  }

  // Exact FQN fallback (e.g. when qualified_name prefix lost leading `\`)
  if (segs.length >= 2) {
    const exact = state.model.byFqn.get(clean);
    if (exact !== undefined) return { kind: "type", cls: exact };
  }

  if (segs.length === 1 && PHP_BUILTIN_CLASSES.has(clean)) {
    return { kind: "external", key: "php" };
  }

  return { kind: "unknown" };
}

export function buildImportEdges(scopes: readonly FileScope[]): {
  imports: GraphEdge[];
  externals: GraphNode[];
} {
  const byKey = new Map<
    string,
    { src: string; dst: string; line: number; packages: Set<string>; alias?: string }
  >();
  const add = (src: string, dst: string, line: number, pkg?: string, alias?: string): void => {
    if (src === dst) return;
    const k = `${src}\u0000${dst}`;
    let acc = byKey.get(k);
    if (acc === undefined) {
      acc = { src, dst, line, packages: new Set(), alias };
      byKey.set(k, acc);
    } else {
      acc.line = Math.min(acc.line, line);
    }
    if (pkg !== undefined && pkg !== "") acc.packages.add(pkg);
  };

  for (const scope of scopes) {
    const src = fileId(scope.file);
    for (const o of scope.outcomes) {
      if (o.target.kind === "file") {
        add(src, fileId(o.target.file), o.line, undefined, o.alias);
      } else if (o.target.kind === "external") {
        add(src, externalId("composer", o.target.key), o.line, o.target.specifier, o.alias);
      }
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
      if (acc.packages.size > 0 || acc.alias !== undefined) {
        edge.meta = {};
        if (acc.alias !== undefined) edge.meta.alias = acc.alias;
        if (acc.packages.size > 0) {
          const pkgs = [...acc.packages].sort(compareText);
          edge.meta.package = pkgs[0];
          edge.meta.packages = pkgs;
        }
      }
      return edge;
    })
    .sort((a, b) => compareText(a.src, b.src) || compareText(a.dst, b.dst));

  const extIds = [...new Set(imports.filter((e) => e.dst.startsWith("ext:")).map((e) => e.dst))];
  const externals: GraphNode[] = extIds.sort(compareText).map((id) => ({
    id,
    kind: "external",
    name: id.slice("ext:composer:".length),
    meta: { ecosystem: "composer" },
  }));

  return { imports, externals };
}
