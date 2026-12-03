import type { FileExtraction } from "@repoatlas/schema";
import { symbolId } from "@repoatlas/schema";
import { compareText } from "./ruby-names.ts";

export interface RubyMethodInfo {
  id: string;
  ownerId: string;
  name: string;
  isStatic: boolean;
  isConstructor: boolean;
}

export interface RubyClassInfo {
  id: string;
  file: string;
  localId: string;
  name: string;
  constPath: string;
  isModule: boolean;
  methods: Map<string, RubyMethodInfo>;
  ctor: RubyMethodInfo | undefined;
  opaqueSupers: boolean;
}

export interface RubyFnInfo {
  id: string;
  file: string;
  name: string;
}

export interface RubyModel {
  classes: RubyClassInfo[];
  byId: Map<string, RubyClassInfo>;
  /** Constant path (`"Admin::User"`) -> all reopened declarations with that path. */
  byConstPath: Map<string, RubyClassInfo[]>;
  /** Short name -> classes/modules. */
  byShortName: Map<string, RubyClassInfo[]>;
  /** Top-level functions by file and globally. */
  fnsByFile: Map<string, Map<string, RubyFnInfo>>;
  existingFiles: Set<string>;
}

/** Reopened parts sharing the same constant path (treated as one member set). */
export function reopenedPeers(model: RubyModel, cls: RubyClassInfo): RubyClassInfo[] {
  const peers = model.byConstPath.get(cls.constPath);
  return peers !== undefined && peers.length > 0 ? peers : [cls];
}

export function buildRubyModel(extractions: readonly FileExtraction[]): RubyModel {
  const sorted = [...extractions].sort((a, b) => compareText(a.file, b.file));
  const classes: RubyClassInfo[] = [];
  const byId = new Map<string, RubyClassInfo>();
  const byConstPath = new Map<string, RubyClassInfo[]>();
  const byShortName = new Map<string, RubyClassInfo[]>();
  const fnsByFile = new Map<string, Map<string, RubyFnInfo>>();
  const existingFiles = new Set<string>();

  for (const ex of sorted) {
    existingFiles.add(ex.file);
    const defs = [...ex.definitions].sort(
      (a, b) => a.span.startLine - b.span.startLine || compareText(a.localId, b.localId),
    );
    const localClasses = new Map<string, RubyClassInfo>();
    const fnMap = new Map<string, RubyFnInfo>();
    fnsByFile.set(ex.file, fnMap);

    for (const def of defs) {
      const id = symbolId(ex.file, def.localId);
      if (def.kind === "class" || def.kind === "interface") {
        const constPath =
          typeof def.meta?.["rb.constPath"] === "string" ? def.meta["rb.constPath"] : def.name;
        const info: RubyClassInfo = {
          id,
          file: ex.file,
          localId: def.localId,
          name: def.name,
          constPath,
          isModule: def.meta?.["rb.kind"] === "module",
          methods: new Map(),
          ctor: undefined,
          opaqueSupers: false,
        };
        classes.push(info);
        byId.set(id, info);
        localClasses.set(def.localId, info);

        const cpList = byConstPath.get(constPath) ?? [];
        cpList.push(info);
        byConstPath.set(constPath, cpList);

        const shortList = byShortName.get(def.name) ?? [];
        shortList.push(info);
        byShortName.set(def.name, shortList);
      } else if (def.kind === "function") {
        fnMap.set(def.name, { id, file: ex.file, name: def.name });
      }
    }

    for (const def of defs) {
      if (def.kind !== "method" || def.parentLocalId === undefined) continue;
      const owner = localClasses.get(def.parentLocalId);
      if (owner === undefined) continue;
      const method: RubyMethodInfo = {
        id: symbolId(ex.file, def.localId),
        ownerId: owner.id,
        name: def.name,
        isStatic: def.meta?.isStatic === true,
        isConstructor: def.meta?.isConstructor === true,
      };
      if (method.isConstructor) owner.ctor = method;
      if (!owner.methods.has(method.name)) owner.methods.set(method.name, method);
    }
  }

  return { classes, byId, byConstPath, byShortName, fnsByFile, existingFiles };
}
