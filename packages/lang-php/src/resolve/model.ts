import type { FileExtraction } from "@repoatlas/schema";
import { symbolId } from "@repoatlas/schema";
import type { Psr4Mapping } from "../prepare/composer.ts";
import { compareText } from "./php-names.ts";

export interface PhpMethodInfo {
  id: string;
  ownerId: string;
  name: string;
  returns: string | undefined;
  isCtor: boolean;
  isStatic: boolean;
}

export interface PhpTypeInfo {
  id: string;
  file: string;
  localId: string;
  name: string;
  namespace: string;
  fqn: string;
  kind: "class" | "interface";
  phpKind: string | undefined;
  methods: Map<string, PhpMethodInfo>;
  ctor: PhpMethodInfo | undefined;
  fields: ReadonlyMap<string, string>;
  opaqueSupers: boolean;
}

export interface PhpFnInfo {
  id: string;
  file: string;
  localId: string;
  name: string;
  namespace: string;
  fqn: string;
  returns: string | undefined;
}

export interface PhpModel {
  types: PhpTypeInfo[];
  byId: Map<string, PhpTypeInfo>;
  byFqn: Map<string, PhpTypeInfo>;
  fnsByFqn: Map<string, PhpFnInfo>;
  fnsByNs: Map<string, Map<string, PhpFnInfo>>;
  byNamespace: Map<string, Map<string, PhpTypeInfo>>;
  namespaces: Set<string>;
  existingFiles: Set<string>;
}

function fieldMap(value: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof value !== "object" || value === null) return out;
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === "string") out.set(k, v);
  }
  return out;
}

export function psr4FileForFqn(
  fqn: string,
  psr4: readonly Psr4Mapping[],
  existingFiles: ReadonlySet<string>,
): string | undefined {
  const clean = fqn.replace(/^\\+/, "");
  for (const mapping of psr4) {
    let rel: string | undefined;
    if (mapping.prefix === "") {
      rel = clean;
    } else if (clean.startsWith(`${mapping.prefix}\\`)) {
      rel = clean.slice(mapping.prefix.length + 1);
    }
    if (rel === undefined || rel === "") continue;
    const relPath = `${rel.replaceAll("\\", "/")}.php`;
    for (const dir of mapping.dirs) {
      const candidate = dir === "" ? relPath : `${dir}/${relPath}`;
      if (existingFiles.has(candidate)) return candidate;
    }
  }
  return undefined;
}

export function buildPhpModel(extractions: readonly FileExtraction[]): PhpModel {
  const sorted = [...extractions].sort((a, b) => compareText(a.file, b.file));
  const types: PhpTypeInfo[] = [];
  const byId = new Map<string, PhpTypeInfo>();
  const byFqn = new Map<string, PhpTypeInfo>();
  const fnsByFqn = new Map<string, PhpFnInfo>();
  const fnsByNs = new Map<string, Map<string, PhpFnInfo>>();
  const byNamespace = new Map<string, Map<string, PhpTypeInfo>>();
  const namespaces = new Set<string>();
  const existingFiles = new Set<string>();

  for (const ex of sorted) {
    existingFiles.add(ex.file);
    const defs = [...ex.definitions].sort(
      (a, b) => a.span.startLine - b.span.startLine || compareText(a.localId, b.localId),
    );
    const localTypes = new Map<string, PhpTypeInfo>();

    for (const def of defs) {
      const ns = typeof def.meta?.["php.namespace"] === "string" ? def.meta["php.namespace"] : "";
      if (ns !== "") namespaces.add(ns);
      const id = symbolId(ex.file, def.localId);
      const fqn = ns === "" ? def.name : `${ns}\\${def.name}`;

      if (def.kind === "class" || def.kind === "interface") {
        const info: PhpTypeInfo = {
          id,
          file: ex.file,
          localId: def.localId,
          name: def.name,
          namespace: ns,
          fqn,
          kind: def.kind,
          phpKind: typeof def.meta?.["php.kind"] === "string" ? def.meta["php.kind"] : undefined,
          methods: new Map(),
          ctor: undefined,
          fields: fieldMap(def.meta?.["php.fields"]),
          opaqueSupers: false,
        };
        types.push(info);
        byId.set(id, info);
        localTypes.set(def.localId, info);
        if (!byFqn.has(fqn)) byFqn.set(fqn, info);
        let nsMap = byNamespace.get(ns);
        if (nsMap === undefined) {
          nsMap = new Map();
          byNamespace.set(ns, nsMap);
        }
        if (!nsMap.has(info.name)) nsMap.set(info.name, info);
      } else if (def.kind === "function") {
        const fn: PhpFnInfo = {
          id,
          file: ex.file,
          localId: def.localId,
          name: def.name,
          namespace: ns,
          fqn,
          returns:
            typeof def.meta?.["php.returns"] === "string" ? def.meta["php.returns"] : undefined,
        };
        if (!fnsByFqn.has(fqn)) fnsByFqn.set(fqn, fn);
        let nsFnMap = fnsByNs.get(ns);
        if (nsFnMap === undefined) {
          nsFnMap = new Map();
          fnsByNs.set(ns, nsFnMap);
        }
        if (!nsFnMap.has(fn.name)) nsFnMap.set(fn.name, fn);
      }
    }

    for (const def of defs) {
      if (def.kind !== "method" || def.parentLocalId === undefined) continue;
      const owner = localTypes.get(def.parentLocalId);
      if (owner === undefined) continue;
      const method: PhpMethodInfo = {
        id: symbolId(ex.file, def.localId),
        ownerId: owner.id,
        name: def.name,
        returns:
          typeof def.meta?.["php.returns"] === "string" ? def.meta["php.returns"] : undefined,
        isCtor: def.meta?.isConstructor === true,
        isStatic: def.meta?.isStatic === true,
      };
      if (method.isCtor) owner.ctor = method;
      if (!owner.methods.has(method.name)) owner.methods.set(method.name, method);
    }
  }

  return { types, byId, byFqn, fnsByFqn, fnsByNs, byNamespace, namespaces, existingFiles };
}
