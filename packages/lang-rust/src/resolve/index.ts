import type { ResolvedRef, ResolveInput } from "@repoatlas/plugin-api";
import {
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
import { readRustProjectInfo } from "../prepare/index.ts";
import { buildRustModel, implOwnerKey, type RustTypeInfo } from "./model.ts";
import { buildModuleTree, fileModKey, type ModuleNode } from "./modules.ts";
import { resolveRustReference } from "./references.ts";
import { compareText, RUST_STOPLIST } from "./rust-names.ts";
import { buildAllScopes, buildImportEdges, type ResolveState, resolveRustPath } from "./scope.ts";

export interface RustResolution {
  result: ResolutionResult;
  summary: ResolutionSummary;
}

function readLocalTypes(ex: FileExtraction): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const raw = ex.meta?.["rust.localTypes"];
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

function resolveTypeItem(
  state: ResolveState,
  mod: ModuleNode,
  pathText: string,
): RustTypeInfo | "external" | undefined {
  const segs = pathText.split("::").filter((s) => s !== "");
  const res = resolveRustPath(state, mod, segs);
  if (res?.kind === "external") return "external";
  if (res?.kind === "item" && "methods" in res.item) return res.item;
  if (segs.length === 1 && segs[0] !== undefined) {
    const candidates = state.model.byShortType.get(segs[0]) ?? [];
    if (candidates.length === 1) return candidates[0];
  }
  return undefined;
}

/** Attaches `impl` blocks (including cross-file `impl Type` and `impl Trait for Type`). */
function attachImplsAndTraits(
  state: ResolveState,
  extractions: readonly FileExtraction[],
): GraphEdge[] {
  const implEdges: GraphEdge[] = [];
  for (const ex of extractions) {
    const facts = state.model.implFactsByFile.get(ex.file) ?? [];
    for (const fact of facts) {
      const mod =
        state.tree.byFileAndMod.get(fileModKey(ex.file, fact.modPath)) ??
        state.tree.byFileAndMod.get(fileModKey(ex.file, []));
      if (mod === undefined) continue;
      const target = resolveTypeItem(state, mod, fact.typeText);
      if (target === undefined || target === "external") continue;
      state.implOwners.set(implOwnerKey(ex.file, fact.implKey), target);

      // Attach methods from this impl block onto `target` if `impl` was in another file or module
      for (const def of ex.definitions) {
        if (def.kind !== "method" || def.meta?.["rust.implKey"] !== fact.implKey) continue;
        const m = state.model.implMethodById.get(`sym:${ex.file}#${def.localId}`);
        if (m === undefined) continue;
        const list = target.methods.get(m.name) ?? [];
        if (!list.some((existing) => existing.id === m.id)) {
          list.push(m);
          target.methods.set(m.name, list);
        }
      }

      if (fact.traitText !== undefined) {
        const traitTarget = resolveTypeItem(state, mod, fact.traitText);
        if (traitTarget !== undefined && traitTarget !== "external") {
          if (!target.traits.includes(traitTarget.id)) target.traits.push(traitTarget.id);
          implEdges.push({
            src: target.id,
            dst: traitTarget.id,
            kind: "implements",
            confidence: "inferred",
            line: fact.line,
          });
        } else {
          target.opaqueTraits = true;
        }
      }
    }
  }
  return implEdges;
}

function isNoise(ref: RawReference, resolved: ResolvedRef): boolean {
  const hasReceiver = ref.receiver !== undefined || ref.receiverKind !== undefined;
  if (ref.kind === "call") {
    return hasReceiver && (RUST_STOPLIST.has(ref.name) || isStoplisted(ref.name));
  }
  return resolved.reason === "no-candidate" && ref.name.length <= 2 && /^[A-Z]/.test(ref.name);
}

export async function resolveRustDetailed(input: ResolveInput): Promise<RustResolution> {
  const extractions = [...input.extractions].sort((a, b) => compareText(a.file, b.file));
  const info = readRustProjectInfo(input.info);
  const depMap = new Map(info.dependencies.map((d) => [d.identName, d]));
  const model = buildRustModel(extractions);
  const tree = buildModuleTree(extractions, info.crates);

  const state: ResolveState = {
    model,
    index: input.index,
    tree,
    dependencies: depMap,
    scopes: new Map(),
    superTraits: new Map(),
    implOwners: new Map(),
  };

  buildAllScopes(state, extractions);
  const implTraitEdges = attachImplsAndTraits(state, extractions);

  const edges: GraphEdge[] = [...implTraitEdges];
  const unresolved: Unresolved[] = [];
  const results: ResolvedRef[] = [];

  for (const ex of extractions) {
    const localByOwner = readLocalTypes(ex);
    for (const ref of ex.references) {
      const localTypes = localByOwner.get(ref.fromLocalId ?? "") ?? new Map<string, string>();
      let resolved: ResolvedRef;
      try {
        resolved = resolveRustReference(state, ex, ref, localTypes);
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

  const { imports, externals } = buildImportEdges(state, tree.modEdges);
  return {
    result: { imports, edges, externals, unresolved },
    summary: summariseResolution(results),
  };
}

export async function rustResolve(input: ResolveInput): Promise<ResolutionResult> {
  return (await resolveRustDetailed(input)).result;
}
