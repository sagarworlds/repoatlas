import type { Definition, FileExtraction } from "@repoatlas/schema";
import { symbolId } from "@repoatlas/schema";
import type { RustImplFact } from "../extract/tree-facts.ts";
import { compareText } from "./rust-names.ts";

export interface RustMethodInfo {
  id: string;
  ownerId: string | undefined;
  name: string;
  returns: string | undefined;
  isStatic: boolean;
  file: string;
  modPath: string[];
}

export interface RustTypeInfo {
  id: string;
  file: string;
  localId: string;
  name: string;
  kind: "class" | "interface";
  modPath: string[];
  methods: Map<string, RustMethodInfo[]>;
  fields: ReadonlyMap<string, string>;
  /** Traits implemented via `impl Trait for Type` (resolved ids). */
  traits: string[];
  opaqueTraits: boolean;
}

export interface RustFnInfo {
  id: string;
  file: string;
  localId: string;
  name: string;
  modPath: string[];
  returns: string | undefined;
}

export interface RustModel {
  types: RustTypeInfo[];
  byId: Map<string, RustTypeInfo>;
  fnsById: Map<string, RustFnInfo>;
  /** `${file}|${modPath.join("::")}` -> short name -> TypeInfo | RustFnInfo */
  itemsByModule: Map<string, Map<string, RustTypeInfo | RustFnInfo>>;
  byShortType: Map<string, RustTypeInfo[]>;
  implMethodById: Map<string, RustMethodInfo>;
  implFactsByFile: Map<string, RustImplFact[]>;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
}

function fieldMap(value: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof value !== "object" || value === null) return out;
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === "string") out.set(k, v);
  }
  return out;
}

function modKey(file: string, modPath: readonly string[]): string {
  return `${file}|${modPath.join("::")}`;
}

function registerModuleItem(
  map: Map<string, Map<string, RustTypeInfo | RustFnInfo>>,
  file: string,
  modPath: readonly string[],
  name: string,
  item: RustTypeInfo | RustFnInfo,
): void {
  const k = modKey(file, modPath);
  let inner = map.get(k);
  if (inner === undefined) {
    inner = new Map();
    map.set(k, inner);
  }
  if (!inner.has(name)) inner.set(name, item);
}

function readImplFacts(ex: FileExtraction): RustImplFact[] {
  const raw = ex.meta?.["rust.impls"];
  if (!Array.isArray(raw)) return [];
  const out: RustImplFact[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    if (
      typeof r.implKey !== "string" ||
      typeof r.typeName !== "string" ||
      typeof r.line !== "number"
    ) {
      continue;
    }
    out.push({
      implKey: r.implKey,
      typeText: typeof r.typeText === "string" ? r.typeText : r.typeName,
      typeName: r.typeName,
      traitText: typeof r.traitText === "string" ? r.traitText : undefined,
      traitName: typeof r.traitName === "string" ? r.traitName : undefined,
      line: r.line,
      startIndex: typeof r.startIndex === "number" ? r.startIndex : 0,
      endIndex: typeof r.endIndex === "number" ? r.endIndex : 0,
      modPath: stringArray(r.modPath),
    });
  }
  return out;
}

export function buildRustModel(extractions: readonly FileExtraction[]): RustModel {
  const sorted = [...extractions].sort((a, b) => compareText(a.file, b.file));
  const types: RustTypeInfo[] = [];
  const byId = new Map<string, RustTypeInfo>();
  const fnsById = new Map<string, RustFnInfo>();
  const itemsByModule = new Map<string, Map<string, RustTypeInfo | RustFnInfo>>();
  const byShortType = new Map<string, RustTypeInfo[]>();
  const implMethodById = new Map<string, RustMethodInfo>();
  const implFactsByFile = new Map<string, RustImplFact[]>();

  for (const ex of sorted) {
    implFactsByFile.set(ex.file, readImplFacts(ex));
    const defs = [...ex.definitions].sort(
      (a, b) => a.span.startLine - b.span.startLine || compareText(a.localId, b.localId),
    );
    const sameFileTypes = new Map<string, RustTypeInfo>();

    for (const def of defs) {
      const modPath = stringArray(def.meta?.["rust.modPath"]);
      const id = symbolId(ex.file, def.localId);
      if (def.kind === "class" || def.kind === "interface") {
        const info: RustTypeInfo = {
          id,
          file: ex.file,
          localId: def.localId,
          name: def.name,
          kind: def.kind,
          modPath,
          methods: new Map(),
          fields: fieldMap(def.meta?.["rust.fields"]),
          traits: [],
          opaqueTraits: false,
        };
        types.push(info);
        byId.set(id, info);
        sameFileTypes.set(`${modPath.join("::")}|${def.name}`, info);
        registerModuleItem(itemsByModule, ex.file, modPath, def.name, info);
        const list = byShortType.get(def.name) ?? [];
        list.push(info);
        byShortType.set(def.name, list);
      } else if (def.kind === "function") {
        const fnInfo: RustFnInfo = {
          id,
          file: ex.file,
          localId: def.localId,
          name: def.name,
          modPath,
          returns:
            typeof def.meta?.["rust.returns"] === "string" ? def.meta["rust.returns"] : undefined,
        };
        fnsById.set(id, fnInfo);
        registerModuleItem(itemsByModule, ex.file, modPath, def.name, fnInfo);
      }
    }

    for (const def of defs) {
      if (def.kind !== "method") continue;
      const modPath = stringArray(def.meta?.["rust.modPath"]);
      const id = symbolId(ex.file, def.localId);
      const owner =
        def.parentLocalId === undefined
          ? undefined
          : byId.get(symbolId(ex.file, def.parentLocalId));
      const method: RustMethodInfo = {
        id,
        ownerId: owner?.id,
        name: def.name,
        returns:
          typeof def.meta?.["rust.returns"] === "string" ? def.meta["rust.returns"] : undefined,
        isStatic: def.meta?.isStatic === true,
        file: ex.file,
        modPath,
      };
      implMethodById.set(id, method);
      if (owner !== undefined) {
        const list = owner.methods.get(method.name) ?? [];
        list.push(method);
        owner.methods.set(method.name, list);
      }
    }
  }

  return {
    types,
    byId,
    fnsById,
    itemsByModule,
    byShortType,
    implMethodById,
    implFactsByFile,
  };
}

export function definitionModPath(def: Definition | undefined): string[] {
  if (def === undefined) return [];
  return stringArray(def.meta?.["rust.modPath"]);
}

export function implOwnerKey(file: string, implKey: string): string {
  return `${file}\u0000${implKey}`;
}
