import type { Definition, FileExtraction } from "@repoatlas/schema";
import { symbolId } from "@repoatlas/schema";
import { compareText } from "./csharp-names.ts";

export interface MethodInfo {
  id: string;
  ownerId: string;
  name: string;
  params: number | undefined;
  paramTypes: string[] | undefined;
  returns: string | undefined;
  isCtor: boolean;
  isStatic: boolean;
}

export interface TypeInfo {
  id: string;
  file: string;
  localId: string;
  name: string;
  namespace: string;
  fqn: string;
  kind: "class" | "interface";
  csKind: string | undefined;
  isPartial: boolean;
  annotations: string[];
  outer: TypeInfo | undefined;
  methods: Map<string, MethodInfo[]>;
  ctors: MethodInfo[];
  nested: Map<string, TypeInfo[]>;
  opaqueSupers: boolean;
  fields: ReadonlyMap<string, string>;
}

export interface CSharpModel {
  types: TypeInfo[];
  byId: Map<string, TypeInfo>;
  /** FQN -> all declarations with that FQN (includes partial parts and multi-project duplicates). */
  byFqn: Map<string, TypeInfo[]>;
  /** namespace -> simple name -> top-level type declarations. */
  byNamespace: Map<string, Map<string, TypeInfo[]>>;
  /** All declared namespaces in the repo (non-empty). */
  namespaces: Set<string>;
  extractionOf: Map<string, FileExtraction>;
}

function fieldMap(value: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof value !== "object" || value === null) return out;
  for (const [name, type] of Object.entries(value)) {
    if (typeof type === "string") out.set(name, type);
  }
  return out;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
}

function stripCollisionSuffix(localId: string): string {
  const at = localId.indexOf("@");
  return at < 0 ? localId : localId.slice(0, at);
}

function sharedDirDepth(a: string, b: string): number {
  const x = a.split("/");
  const y = b.split("/");
  let n = 0;
  while (n < x.length - 1 && n < y.length - 1 && x[n] === y[n]) n++;
  return n;
}

export function nearestType(candidates: readonly TypeInfo[], fromFile: string): TypeInfo {
  let best = candidates[0] as TypeInfo;
  let bestDepth = sharedDirDepth(best.file, fromFile);
  for (const c of candidates.slice(1)) {
    const depth = sharedDirDepth(c.file, fromFile);
    if (depth > bestDepth) {
      best = c;
      bestDepth = depth;
    }
  }
  return best;
}

/**
 * Resolves a set of candidate `TypeInfo` entries sharing an FQN:
 * - If any are partial, returns all partial declarations with that FQN (one member set).
 * - Otherwise returns the single declaration nearest to `fromFile`.
 */
export function selectTypesForFqn(candidates: readonly TypeInfo[], fromFile: string): TypeInfo[] {
  if (candidates.length <= 1) return [...candidates];
  const partials = candidates.filter((c) => c.isPartial);
  if (partials.length > 0) return partials;
  return [nearestType(candidates, fromFile)];
}

/** All partial parts sharing `cls.fqn`, or just `[cls]` for non-partial types. */
export function partialPeers(model: CSharpModel, cls: TypeInfo): TypeInfo[] {
  if (!cls.isPartial) return [cls];
  const all = model.byFqn.get(cls.fqn);
  if (all === undefined || all.length <= 1) return [cls];
  const partials = all.filter((c) => c.isPartial);
  return partials.length > 0 ? partials : [cls];
}

function addToBucket<K>(map: Map<K, TypeInfo[]>, key: K, item: TypeInfo): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [item]);
  else list.push(item);
}

function methodFromDef(extraction: FileExtraction, def: Definition, ownerId: string): MethodInfo {
  const meta = def.meta ?? {};
  const rawParamTypes = stringArray(meta["cs.paramTypes"]);
  return {
    id: symbolId(extraction.file, def.localId),
    ownerId,
    name: def.name,
    params: typeof meta["cs.params"] === "number" ? meta["cs.params"] : undefined,
    paramTypes: rawParamTypes.length > 0 ? rawParamTypes : undefined,
    returns: typeof meta["cs.returns"] === "string" ? meta["cs.returns"] : undefined,
    isCtor: meta.isConstructor === true,
    isStatic: meta.isStatic === true,
  };
}

export function buildCSharpModel(extractions: readonly FileExtraction[]): CSharpModel {
  const sorted = [...extractions].sort((a, b) => compareText(a.file, b.file));
  const types: TypeInfo[] = [];
  const byId = new Map<string, TypeInfo>();
  const byFqn = new Map<string, TypeInfo[]>();
  const byNamespace = new Map<string, Map<string, TypeInfo[]>>();
  const namespaces = new Set<string>();
  const extractionOf = new Map<string, FileExtraction>();

  for (const extraction of sorted) {
    extractionOf.set(extraction.file, extraction);
    const nsList = stringArray(extraction.meta?.["cs.namespaces"]);
    for (const ns of nsList) if (ns !== "") namespaces.add(ns);

    const localById = new Map<string, TypeInfo>();
    const defs = [...extraction.definitions].sort(
      (a, b) => a.span.startLine - b.span.startLine || compareText(a.localId, b.localId),
    );

    for (const def of defs) {
      if (def.kind !== "class" && def.kind !== "interface") continue;
      const id = symbolId(extraction.file, def.localId);
      if (byId.has(id)) continue;
      const ns = typeof def.meta?.["cs.namespace"] === "string" ? def.meta["cs.namespace"] : "";
      if (ns !== "") namespaces.add(ns);
      const outer = def.parentLocalId === undefined ? undefined : localById.get(def.parentLocalId);
      const plainLocal = stripCollisionSuffix(def.localId);
      const fqn = ns === "" ? plainLocal : `${ns}.${plainLocal}`;
      const info: TypeInfo = {
        id,
        file: extraction.file,
        localId: def.localId,
        name: def.name,
        namespace: ns,
        fqn,
        kind: def.kind,
        csKind: typeof def.meta?.["cs.kind"] === "string" ? def.meta["cs.kind"] : undefined,
        isPartial: def.meta?.partial === true,
        annotations: stringArray(def.meta?.["cs.annotations"]),
        outer,
        methods: new Map(),
        ctors: [],
        nested: new Map(),
        opaqueSupers: false,
        fields: fieldMap(def.meta?.["cs.fields"]),
      };
      types.push(info);
      byId.set(id, info);
      localById.set(def.localId, info);
      addToBucket(byFqn, fqn, info);

      if (outer !== undefined) {
        addToBucket(outer.nested, info.name, info);
      } else {
        let nsMap = byNamespace.get(ns);
        if (nsMap === undefined) {
          nsMap = new Map();
          byNamespace.set(ns, nsMap);
        }
        addToBucket(nsMap, info.name, info);
      }
    }

    for (const def of defs) {
      if (def.kind !== "method" || def.parentLocalId === undefined) continue;
      const owner = localById.get(def.parentLocalId);
      if (owner === undefined) continue;
      const method = methodFromDef(extraction, def, owner.id);
      if (method.isCtor) {
        owner.ctors.push(method);
      } else {
        const list = owner.methods.get(method.name);
        if (list === undefined) owner.methods.set(method.name, [method]);
        else list.push(method);
      }
    }
  }

  return { types, byId, byFqn, byNamespace, namespaces, extractionOf };
}

/** Chain of enclosing types from innermost to outermost, with optional partial peers included. */
export function typeChain(
  model: CSharpModel,
  extraction: FileExtraction,
  localId: string | undefined,
): TypeInfo[] {
  if (localId === undefined) return [];
  const def = extraction.definitions.find((d) => d.localId === localId);
  if (def === undefined) return [];
  let start = model.byId.get(symbolId(extraction.file, def.localId));
  if (start === undefined && def.parentLocalId !== undefined) {
    start = model.byId.get(symbolId(extraction.file, def.parentLocalId));
  }
  const chain: TypeInfo[] = [];
  let cur = start;
  while (cur !== undefined) {
    chain.push(cur);
    cur = cur.outer;
  }
  return chain;
}
