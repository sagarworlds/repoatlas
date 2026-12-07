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
import { readPhpProjectInfo } from "../prepare/index.ts";
import { buildPhpModel } from "./model.ts";
import { compareText, PHP_STOPLIST } from "./php-names.ts";
import { resolvePhpReference } from "./references.ts";
import {
  buildFileScope,
  buildImportEdges,
  type FileScope,
  lookupPhpType,
  type ResolveState,
} from "./scope.ts";

export interface PhpResolution {
  result: ResolutionResult;
  summary: ResolutionSummary;
}

function readLocalTypes(ex: FileExtraction): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const raw = ex.meta?.["php.localTypes"];
  if (typeof raw !== "object" || raw === null) return out;
  for (const [owner, bucket] of Object.entries(raw)) {
    if (typeof bucket !== "object" || bucket === null) continue;
    const inner = new Map<string, string>();
    for (const [k, v] of Object.entries(bucket)) {
      if (typeof v === "string") inner.set(k, v);
    }
    out.set(owner, inner);
  }
  return out;
}

function joinPhpName(receiver: string | undefined, name: string): string {
  if (receiver === undefined) return name;
  if (receiver === "\\") return `\\${name}`;
  return `${receiver}\\${name}`;
}

function resolveSuperTypes(state: ResolveState, extractions: readonly FileExtraction[]): void {
  const ctx: ResolveContext = { index: state.index, bindings: new Map(), language: "php" };
  const resolveFn = (
    _ctx: ResolveContext,
    extraction: FileExtraction,
    ref: RawReference,
  ): ResolvedRef => {
    const scope = state.scopes.get(extraction.file);
    if (scope === undefined) return { targets: [], unresolved: true, reason: "no-candidate" };
    const cls =
      ref.fromLocalId === undefined
        ? undefined
        : state.model.byId.get(symbolId(extraction.file, ref.fromLocalId));
    const ns = cls?.namespace ?? scope.primaryNamespace;
    const text = joinPhpName(ref.receiver, ref.name);
    const hit = lookupPhpType(state, scope, ns, text);
    if (hit.kind === "type") {
      return { targets: [{ nodeId: hit.cls.id, confidence: "inferred" }], step: "type-name" };
    }
    return { targets: [], unresolved: true, reason: "no-candidate" };
  };
  applySuperTypes(ctx, extractions, resolveFn);
  state.superTypes = ctx.superTypes ?? new Map();

  for (const ex of extractions) {
    const scope = state.scopes.get(ex.file);
    if (scope === undefined) continue;
    for (const ref of ex.references) {
      if ((ref.kind !== "extends" && ref.kind !== "implements") || ref.fromLocalId === undefined) {
        continue;
      }
      const cls = state.model.byId.get(symbolId(ex.file, ref.fromLocalId));
      if (cls === undefined) continue;
      const text = joinPhpName(ref.receiver, ref.name);
      const hit = lookupPhpType(state, scope, cls.namespace, text);
      if (hit.kind !== "type") cls.opaqueSupers = true;
    }
  }
}

function isNoise(ref: RawReference, resolved: ResolvedRef): boolean {
  const hasReceiver = ref.receiver !== undefined || ref.receiverKind !== undefined;
  return (
    ref.kind === "call" &&
    hasReceiver &&
    (PHP_STOPLIST.has(ref.name) || isStoplisted(ref.name)) &&
    resolved.reason !== "ambiguous"
  );
}

export async function resolvePhpDetailed(input: ResolveInput): Promise<PhpResolution> {
  const extractions = [...input.extractions].sort((a, b) => compareText(a.file, b.file));
  const info = readPhpProjectInfo(input.info);
  const model = buildPhpModel(extractions);
  const state: ResolveState = {
    model,
    index: input.index,
    psr4: info.psr4,
    requirePackages: info.requirePackages,
    superTypes: new Map(),
    scopes: new Map(),
  };

  for (const ex of extractions) {
    state.scopes.set(ex.file, buildFileScope(state, ex));
  }
  resolveSuperTypes(state, extractions);

  const edges: GraphEdge[] = [];
  const unresolved: Unresolved[] = [];
  const results: ResolvedRef[] = [];
  const scopes: FileScope[] = [];

  for (const ex of extractions) {
    const scope = state.scopes.get(ex.file);
    if (scope === undefined) continue;
    scopes.push(scope);
    const localByOwner = readLocalTypes(ex);
    for (const ref of ex.references) {
      const localTypes = localByOwner.get(ref.fromLocalId ?? "") ?? new Map<string, string>();
      let resolved: ResolvedRef;
      try {
        resolved = resolvePhpReference(state, ex, scope, ref, localTypes);
      } catch {
        resolved = { targets: [], unresolved: true, reason: "no-candidate" };
      }
      results.push(resolved);
      edges.push(...toEdges(ex, ref, resolved));
      const missed = resolved.targets.length === 0 && resolved.unresolved === true;
      if (missed && resolved.reason !== "external" && !isNoise(ref, resolved)) {
        unresolved.push(toUnresolved(ex, ref));
      }
    }
  }

  const { imports, externals } = buildImportEdges(scopes);
  return {
    result: { imports, edges, externals, unresolved },
    summary: summariseResolution(results),
  };
}

export async function phpResolve(input: ResolveInput): Promise<ResolutionResult> {
  return (await resolvePhpDetailed(input)).result;
}
