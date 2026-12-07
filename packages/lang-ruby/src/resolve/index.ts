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
  GraphNode,
  RawReference,
  ResolutionResult,
  Unresolved,
} from "@repoatlas/schema";
import { externalId, fileId, symbolId } from "@repoatlas/schema";
import type { RubyRequireFact } from "../extract/tree-facts.ts";
import { readRubyProjectInfo } from "../prepare/index.ts";
import { buildRubyModel, reopenedPeers } from "./model.ts";
import { lookupRubyConstant, type RubyResolveState, resolveRubyReference } from "./references.ts";
import { compareText, externalGemKey, RUBY_STOPLIST } from "./ruby-names.ts";

export interface RubyResolution {
  result: ResolutionResult;
  summary: ResolutionSummary;
}

function dirOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

function normalizePosix(p: string): string {
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

function readRequires(ex: FileExtraction): RubyRequireFact[] {
  const raw = ex.meta?.["rb.requires"];
  if (!Array.isArray(raw)) return [];
  const out: RubyRequireFact[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.specifier !== "string" || typeof r.line !== "number") continue;
    out.push({
      line: r.line,
      kind: r.kind === "require_relative" ? "require_relative" : "require",
      specifier: r.specifier,
    });
  }
  return out;
}

function resolveRequireTarget(
  fromFile: string,
  req: RubyRequireFact,
  existingFiles: ReadonlySet<string>,
): { kind: "file"; file: string } | { kind: "external"; gem: string } | { kind: "unresolved" } {
  const withRb = req.specifier.endsWith(".rb") ? req.specifier : `${req.specifier}.rb`;
  if (req.kind === "require_relative" || req.specifier.startsWith(".")) {
    const dir = dirOf(fromFile);
    const candidate = normalizePosix(dir === "" ? withRb : `${dir}/${withRb}`);
    if (existingFiles.has(candidate)) return { kind: "file", file: candidate };
    return { kind: "unresolved" };
  }
  for (const base of ["lib", "app", ""]) {
    const candidate = base === "" ? withRb : `${base}/${withRb}`;
    if (existingFiles.has(candidate)) return { kind: "file", file: candidate };
  }
  return { kind: "external", gem: externalGemKey(req.specifier) };
}

function resolveInheritanceAndMixins(
  state: RubyResolveState,
  extractions: readonly FileExtraction[],
): void {
  const ctx: ResolveContext = { index: state.index, bindings: new Map(), language: "ruby" };
  const resolveFn = (
    _ctx: ResolveContext,
    extraction: FileExtraction,
    ref: RawReference,
  ): ResolvedRef => {
    const own =
      ref.fromLocalId === undefined
        ? undefined
        : state.model.byId.get(symbolId(extraction.file, ref.fromLocalId));
    const text = ref.receiver === undefined ? ref.name : `${ref.receiver}::${ref.name}`;
    const hit = lookupRubyConstant(state, extraction.file, own, text);
    if (hit !== undefined && hit[0] !== undefined) {
      return { targets: [{ nodeId: hit[0].id, confidence: "inferred" }], step: "type-name" };
    }
    return { targets: [], unresolved: true, reason: "no-candidate" };
  };
  applySuperTypes(ctx, extractions, resolveFn);
  state.superTypes = ctx.superTypes ?? new Map();

  for (const ex of extractions) {
    for (const ref of ex.references) {
      if ((ref.kind !== "extends" && ref.kind !== "implements") || ref.fromLocalId === undefined) {
        continue;
      }
      const cls = state.model.byId.get(symbolId(ex.file, ref.fromLocalId));
      if (cls === undefined) continue;
      const text = ref.receiver === undefined ? ref.name : `${ref.receiver}::${ref.name}`;
      const hit = lookupRubyConstant(state, ex.file, cls, text);
      if (hit === undefined) {
        for (const peer of reopenedPeers(state.model, cls)) peer.opaqueSupers = true;
      }
    }
  }
}

function isNoise(ref: RawReference, resolved: ResolvedRef): boolean {
  const hasReceiver = ref.receiver !== undefined || ref.receiverKind !== undefined;
  return (
    ref.kind === "call" &&
    hasReceiver &&
    (RUBY_STOPLIST.has(ref.name) || isStoplisted(ref.name)) &&
    resolved.reason !== "ambiguous"
  );
}

export async function resolveRubyDetailed(input: ResolveInput): Promise<RubyResolution> {
  const extractions = [...input.extractions].sort((a, b) => compareText(a.file, b.file));
  const info = readRubyProjectInfo(input.info);
  const model = buildRubyModel(extractions);

  const requiredFiles = new Map<string, Set<string>>();
  const hasExternalRequires = new Set<string>();
  const importMap = new Map<string, GraphEdge>();

  for (const ex of extractions) {
    const reqSet = new Set<string>();
    requiredFiles.set(ex.file, reqSet);
    for (const req of readRequires(ex)) {
      const target = resolveRequireTarget(ex.file, req, model.existingFiles);
      const src = fileId(ex.file);
      if (target.kind === "file") {
        reqSet.add(target.file);
        const dst = fileId(target.file);
        if (src !== dst && !importMap.has(`${src}\u0000${dst}`)) {
          importMap.set(`${src}\u0000${dst}`, {
            src,
            dst,
            kind: "imports",
            confidence: "exact",
            line: req.line,
          });
        }
      } else if (target.kind === "external") {
        hasExternalRequires.add(ex.file);
        const dst = externalId("rubygems", target.gem);
        const key = `${src}\u0000${dst}`;
        if (!importMap.has(key)) {
          importMap.set(key, {
            src,
            dst,
            kind: "imports",
            confidence: "inferred",
            line: req.line,
            meta: { package: req.specifier, packages: [req.specifier] },
          });
        }
      }
    }
  }

  const state: RubyResolveState = {
    model,
    index: input.index,
    info,
    superTypes: new Map(),
    requiredFiles,
    hasExternalRequires,
  };

  resolveInheritanceAndMixins(state, extractions);

  const edges: GraphEdge[] = [];
  const unresolved: Unresolved[] = [];
  const results: ResolvedRef[] = [];

  for (const ex of extractions) {
    for (const ref of ex.references) {
      let resolved: ResolvedRef;
      try {
        resolved = resolveRubyReference(state, ex, ref);
      } catch {
        resolved = { targets: [], unresolved: true, reason: "no-candidate" };
      }
      results.push(resolved);
      if (ref.kind === "implements") {
        // Mixins (`include`/`extend`/`prepend`) emit `extends` with `meta.mixin = true`
        for (const t of resolved.targets) {
          edges.push({
            src:
              ref.fromLocalId === undefined ? fileId(ex.file) : symbolId(ex.file, ref.fromLocalId),
            dst: t.nodeId,
            kind: "extends",
            confidence: t.confidence,
            line: ref.line,
            meta: { mixin: true },
          });
        }
      } else {
        edges.push(...toEdges(ex, ref, resolved));
      }
      const missed = resolved.targets.length === 0 && resolved.unresolved === true;
      if (missed && resolved.reason !== "external" && !isNoise(ref, resolved)) {
        unresolved.push(toUnresolved(ex, ref));
      }
    }
  }

  const imports = [...importMap.values()].sort(
    (a, b) => compareText(a.src, b.src) || compareText(a.dst, b.dst),
  );
  const extIds = [...new Set(imports.filter((e) => e.dst.startsWith("ext:")).map((e) => e.dst))];
  const externals: GraphNode[] = extIds.sort(compareText).map((id) => ({
    id,
    kind: "external",
    name: id.slice("ext:rubygems:".length),
    meta: { ecosystem: "rubygems" },
  }));

  return {
    result: { imports, edges, externals, unresolved },
    summary: summariseResolution(results),
  };
}

export async function rubyResolve(input: ResolveInput): Promise<ResolutionResult> {
  return (await resolveRubyDetailed(input)).result;
}
