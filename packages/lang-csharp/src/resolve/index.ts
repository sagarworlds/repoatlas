import type { ResolveContext, ResolvedRef, ResolveInput } from "@repoatlas/plugin-api";
import {
  applySuperTypes,
  isStoplisted,
  type ResolutionSummary,
  summariseResolution,
  toEdges,
  toUnresolved,
} from "@repoatlas/plugin-api";
import type {
  FileExtraction,
  GraphEdge,
  RawReference,
  ResolutionResult,
  Unresolved,
} from "@repoatlas/schema";
import { symbolId } from "@repoatlas/schema";
import { readCSharpProjectInfo } from "../prepare/index.ts";
import { CSHARP_STOPLIST, compareText, OBJECT_METHODS } from "./csharp-names.ts";
import { buildImportEdges } from "./import-edges.ts";
import { buildCSharpModel, partialPeers, typeChain } from "./model.ts";
import { assignCallArgs } from "./overloads.ts";
import {
  looksLikeTypeVariable,
  type RefEnv,
  resolveCSharpReference,
  typeText,
} from "./references.ts";
import {
  buildFileScope,
  collectGlobalUsings,
  type FileScope,
  lookupTypeName,
  type ResolveState,
} from "./scope.ts";

export interface CSharpResolution {
  result: ResolutionResult;
  summary: ResolutionSummary;
}

function readLocalTypes(extraction: FileExtraction): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const raw = extraction.meta?.["cs.localTypes"];
  if (typeof raw !== "object" || raw === null) return out;
  for (const [owner, entries] of Object.entries(raw)) {
    if (typeof entries !== "object" || entries === null) continue;
    const inner = new Map<string, string>();
    for (const [name, type] of Object.entries(entries)) {
      if (typeof type === "string") inner.set(name, type);
    }
    out.set(owner, inner);
  }
  return out;
}

function resolveSuperTypes(state: ResolveState, extractions: readonly FileExtraction[]): void {
  const ctx: ResolveContext = { index: state.index, bindings: new Map(), language: "csharp" };
  const resolveFn = (
    _ctx: ResolveContext,
    extraction: FileExtraction,
    ref: RawReference,
  ): ResolvedRef => {
    const scope = state.scopes.get(extraction.file);
    if (scope === undefined) return { targets: [], unresolved: true, reason: "no-candidate" };
    const chain = typeChain(state.model, extraction, ref.fromLocalId);
    const ns = chain[0]?.namespace ?? scope.primaryNamespace;
    const hit = lookupTypeName(state, scope, chain, ns, typeText(ref));
    if (hit.kind === "types" && hit.types[0] !== undefined) {
      return { targets: [{ nodeId: hit.types[0].id, confidence: "inferred" }], step: "type-name" };
    }
    return { targets: [], unresolved: true, reason: "no-candidate" };
  };
  for (let pass = 0; pass < 2; pass++) {
    applySuperTypes(ctx, extractions, resolveFn);
    state.superTypes = ctx.superTypes ?? new Map();
  }
  for (const extraction of extractions) {
    const scope = state.scopes.get(extraction.file);
    if (scope === undefined) continue;
    for (const ref of extraction.references) {
      if ((ref.kind !== "extends" && ref.kind !== "implements") || ref.fromLocalId === undefined) {
        continue;
      }
      const cls = state.model.byId.get(symbolId(extraction.file, ref.fromLocalId));
      if (cls === undefined) continue;
      const chain = typeChain(state.model, extraction, ref.fromLocalId);
      const hit = lookupTypeName(state, scope, chain, cls.namespace, typeText(ref));
      if (hit.kind !== "types") {
        for (const peer of partialPeers(state.model, cls)) peer.opaqueSupers = true;
      }
    }
  }
}

function isNoise(ref: RawReference, resolved: ResolvedRef): boolean {
  const hasReceiver = ref.receiver !== undefined || ref.receiverKind !== undefined;
  if (ref.kind === "call") {
    if (OBJECT_METHODS.has(ref.name)) return true;
    return hasReceiver && (CSHARP_STOPLIST.has(ref.name) || isStoplisted(ref.name));
  }
  return resolved.reason === "no-candidate" && looksLikeTypeVariable(ref.name);
}

/** Adjusts `base_list` references: `class -> interface` becomes `implements`; else `extends`. */
function adjustBaseEdgeKind(
  state: ResolveState,
  extraction: FileExtraction,
  ref: RawReference,
  resolved: ResolvedRef,
): RawReference {
  if (ref.kind !== "extends" || ref.fromLocalId === undefined) return ref;
  const srcType = state.model.byId.get(symbolId(extraction.file, ref.fromLocalId));
  const dstId = resolved.targets[0]?.nodeId;
  const dstType = dstId === undefined ? undefined : state.model.byId.get(dstId);
  if (srcType?.kind === "class" && dstType?.kind === "interface") {
    return { ...ref, kind: "implements" };
  }
  return ref;
}

export async function resolveCSharpDetailed(input: ResolveInput): Promise<CSharpResolution> {
  const extractions = [...input.extractions].sort((a, b) => compareText(a.file, b.file));
  const model = buildCSharpModel(extractions);
  const info = readCSharpProjectInfo(input.info);
  const state: ResolveState = {
    model,
    index: input.index,
    packageIds: info.packageIds,
    superTypes: new Map(),
    namespaceNames: [...model.namespaces].sort(compareText),
    globalUsings: collectGlobalUsings(extractions),
    scopes: new Map(),
  };

  for (const extraction of extractions) {
    state.scopes.set(extraction.file, buildFileScope(state, extraction));
  }
  resolveSuperTypes(state, extractions);

  const edges: GraphEdge[] = [];
  const unresolved: Unresolved[] = [];
  const results: ResolvedRef[] = [];
  const scopes: FileScope[] = [];

  for (const extraction of extractions) {
    const scope = state.scopes.get(extraction.file);
    if (scope === undefined) continue;
    scopes.push(scope);
    for (const outcome of scope.outcomes) {
      if (outcome.target.kind === "unresolved") {
        unresolved.push({
          file: extraction.file,
          line: outcome.line,
          name: outcome.specifier,
          kind: "import",
        });
      }
    }
    const env: RefEnv = {
      state,
      extraction,
      scope,
      args: assignCallArgs(extraction),
      localTypesByOwner: readLocalTypes(extraction),
    };
    for (const ref of extraction.references) {
      let resolved: ResolvedRef;
      try {
        resolved = resolveCSharpReference(env, ref);
      } catch {
        resolved = { targets: [], unresolved: true, reason: "no-candidate" };
      }
      results.push(resolved);
      const effectiveRef = adjustBaseEdgeKind(state, extraction, ref, resolved);
      edges.push(...toEdges(extraction, effectiveRef, resolved));
      const missed = resolved.targets.length === 0 && resolved.unresolved === true;
      if (missed && resolved.reason !== "external" && !isNoise(ref, resolved)) {
        unresolved.push(toUnresolved(extraction, effectiveRef));
      }
    }
  }

  const { imports, externals } = buildImportEdges(scopes);
  return {
    result: { imports, edges, externals, unresolved },
    summary: summariseResolution(results),
  };
}

export async function csharpResolve(input: ResolveInput): Promise<ResolutionResult> {
  return (await resolveCSharpDetailed(input)).result;
}
