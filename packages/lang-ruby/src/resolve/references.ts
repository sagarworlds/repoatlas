import type { ResolvedRef } from "@repoatlas/plugin-api";
import { isStoplisted, nameMatchCandidates } from "@repoatlas/plugin-api";
import type { FileExtraction, RawReference } from "@repoatlas/schema";
import { symbolId } from "@repoatlas/schema";
import type { RubyProjectInfo } from "../prepare/index.ts";
import { type RubyClassInfo, type RubyMethodInfo, type RubyModel, reopenedPeers } from "./model.ts";
import { RUBY_STOPLIST } from "./ruby-names.ts";
import { zeitwerkResolve } from "./zeitwerk.ts";

export const EXTERNAL_RESULT: ResolvedRef = { targets: [], unresolved: true, reason: "external" };
export const NO_CANDIDATE: ResolvedRef = { targets: [], unresolved: true, reason: "no-candidate" };

export interface RubyResolveState {
  model: RubyModel;
  index: import("@repoatlas/plugin-api").SymbolIndex;
  info: RubyProjectInfo;
  superTypes: Map<string, string[]>;
  /** files required by each file (used to prefer required definitions). */
  requiredFiles: Map<string, Set<string>>;
  /** files with external `require` statements. */
  hasExternalRequires: Set<string>;
}

export function supersOf(state: RubyResolveState, cls: RubyClassInfo): RubyClassInfo[] {
  const out: RubyClassInfo[] = [];
  const seen = new Set<string>();
  for (const peer of reopenedPeers(state.model, cls)) {
    for (const id of state.superTypes.get(peer.id) ?? []) {
      const sup = state.model.byId.get(id);
      if (sup !== undefined && !seen.has(sup.id)) {
        seen.add(sup.id);
        out.push(sup);
      }
    }
  }
  return out;
}

export function hierarchyOf(state: RubyResolveState, cls: RubyClassInfo): RubyClassInfo[] {
  const order: RubyClassInfo[] = [];
  const seen = new Set<string>();
  const visit = (c: RubyClassInfo, depth: number): void => {
    if (depth > 32 || seen.has(c.id)) return;
    for (const peer of reopenedPeers(state.model, c)) {
      if (seen.has(peer.id)) continue;
      seen.add(peer.id);
      order.push(peer);
    }
    for (const sup of supersOf(state, c)) visit(sup, depth + 1);
  };
  visit(cls, 0);
  return order;
}

export function lookupRubyConstant(
  state: RubyResolveState,
  fromFile: string,
  enclosing: RubyClassInfo | undefined,
  rawText: string,
): RubyClassInfo[] | undefined {
  const clean = rawText.replace(/\s+/g, "").replace(/^::/, "");
  if (clean === "") return undefined;

  // 1. Nested constant relative to enclosing class/module (`App::Mixins`)
  if (enclosing !== undefined && !rawText.startsWith("::")) {
    const parts = enclosing.constPath.split("::");
    for (let i = parts.length; i >= 1; i--) {
      const candidate = `${parts.slice(0, i).join("::")}::${clean}`;
      const hit = state.model.byConstPath.get(candidate);
      if (hit !== undefined && hit.length > 0) return hit;
    }
  }

  // 2. Exact constant path
  const exact = state.model.byConstPath.get(clean);
  if (exact !== undefined && exact.length > 0) return exact;

  // 3. Rails/Zeitwerk heuristic
  const zeit = zeitwerkResolve(state.model, state.info, clean);
  if (zeit !== undefined && zeit.length > 0) return zeit;

  // 4. Short name in required files, then repo-unique short name
  if (!clean.includes("::")) {
    const shortHits = state.model.byShortName.get(clean) ?? [];
    const reqs = state.requiredFiles.get(fromFile);
    if (reqs !== undefined) {
      const inReq = shortHits.filter((c) => reqs.has(c.file));
      if (inReq.length > 0) return inReq;
    }
    const distinctPaths = new Set(shortHits.map((c) => c.constPath));
    if (distinctPaths.size === 1 && shortHits.length > 0) return shortHits;
  }

  return undefined;
}

function findMethodInHierarchy(
  state: RubyResolveState,
  classes: readonly RubyClassInfo[],
  name: string,
): RubyMethodInfo | undefined {
  for (const root of classes) {
    for (const c of hierarchyOf(state, root)) {
      const m = c.methods.get(name);
      if (m !== undefined) return m;
    }
  }
  return undefined;
}

function enclosingClass(
  state: RubyResolveState,
  extraction: FileExtraction,
  fromLocalId: string | undefined,
): RubyClassInfo | undefined {
  if (fromLocalId === undefined) return undefined;
  const def = extraction.definitions.find((d) => d.localId === fromLocalId);
  if (def === undefined) return undefined;
  return (
    state.model.byId.get(symbolId(extraction.file, def.localId)) ??
    (def.parentLocalId === undefined
      ? undefined
      : state.model.byId.get(symbolId(extraction.file, def.parentLocalId)))
  );
}

function nameMatch(state: RubyResolveState, ref: RawReference, hasReceiver: boolean): ResolvedRef {
  const candidates = nameMatchCandidates(state.index, ref.name, "ruby", hasReceiver, RUBY_STOPLIST);
  if (candidates.length > 0) {
    return {
      targets: candidates
        .map((n) => ({ nodeId: n.id, confidence: "name-match" as const }))
        .sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0)),
      step: "name-match",
    };
  }
  const anyCallable = (state.index.byShortName.get(ref.name) ?? []).some(
    (n) => n.language === "ruby" && (n.kind === "function" || n.kind === "method"),
  );
  const stoplisted = isStoplisted(ref.name, RUBY_STOPLIST);
  return {
    targets: [],
    unresolved: true,
    reason: anyCallable && !stoplisted ? "ambiguous" : "no-candidate",
  };
}

export function resolveRubyReference(
  state: RubyResolveState,
  extraction: FileExtraction,
  ref: RawReference,
): ResolvedRef {
  const own = enclosingClass(state, extraction, ref.fromLocalId);

  if (ref.kind === "extends" || ref.kind === "implements") {
    const text = ref.receiver === undefined ? ref.name : `${ref.receiver}::${ref.name}`;
    const hit = lookupRubyConstant(state, extraction.file, own, text);
    if (hit !== undefined && hit[0] !== undefined) {
      return { targets: [{ nodeId: hit[0].id, confidence: "inferred" }], step: "type-name" };
    }
    return state.hasExternalRequires.has(extraction.file) ? EXTERNAL_RESULT : NO_CANDIDATE;
  }

  const kind = ref.receiverKind;
  const hasReceiver = ref.receiver !== undefined || kind !== undefined;

  if (kind === "self") {
    if (own === undefined) return NO_CANDIDATE;
    const m = findMethodInHierarchy(state, [own], ref.name);
    if (m !== undefined) {
      return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "self" };
    }
    return own.opaqueSupers ? EXTERNAL_RESULT : nameMatch(state, ref, true);
  }

  if (kind === "super") {
    if (own === undefined) return NO_CANDIDATE;
    const supers = supersOf(state, own);
    const m = findMethodInHierarchy(state, supers, ref.name);
    if (m !== undefined) {
      return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "super" };
    }
    return own.opaqueSupers ? EXTERNAL_RESULT : NO_CANDIDATE;
  }

  if (!hasReceiver) {
    if (own !== undefined) {
      const m = findMethodInHierarchy(state, [own], ref.name);
      if (m !== undefined) {
        return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "self" };
      }
    }
    const localFn = state.model.fnsByFile.get(extraction.file)?.get(ref.name);
    if (localFn !== undefined) {
      return { targets: [{ nodeId: localFn.id, confidence: "inferred" }], step: "local" };
    }
    const reqs = state.requiredFiles.get(extraction.file);
    if (reqs !== undefined) {
      for (const reqFile of reqs) {
        const fn = state.model.fnsByFile.get(reqFile)?.get(ref.name);
        if (fn !== undefined) {
          return { targets: [{ nodeId: fn.id, confidence: "inferred" }], step: "binding" };
        }
      }
    }
    return nameMatch(state, ref, false);
  }

  // Constant receiver: `User.create(...)`, `Admin::User.new(...)`
  if (
    ref.receiver !== undefined &&
    ref.receiverKind !== "call" &&
    /^(?:::)?[A-Z]\w*(?:::[A-Z]\w*)*$/.test(ref.receiver)
  ) {
    const clsHits = lookupRubyConstant(state, extraction.file, own, ref.receiver);
    if (clsHits !== undefined && clsHits[0] !== undefined) {
      if (ref.name === "new") {
        for (const peer of clsHits) {
          if (peer.ctor !== undefined) {
            return { targets: [{ nodeId: peer.ctor.id, confidence: "inferred" }], step: "static" };
          }
        }
        return {
          targets: [{ nodeId: clsHits[0].id, confidence: "inferred" }],
          asReference: true,
          step: "type-name",
        };
      }
      const m = findMethodInHierarchy(state, clsHits, ref.name);
      if (m !== undefined) {
        return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "static" };
      }
      return clsHits.some((c) => c.opaqueSupers) ? EXTERNAL_RESULT : NO_CANDIDATE;
    }
    if (state.hasExternalRequires.has(extraction.file)) return EXTERNAL_RESULT;
  }

  // Local variable with receiverTypeHint (`u.save`)
  if (ref.receiverTypeHint !== undefined) {
    const clsHits = lookupRubyConstant(state, extraction.file, own, ref.receiverTypeHint);
    if (clsHits !== undefined) {
      const m = findMethodInHierarchy(state, clsHits, ref.name);
      if (m !== undefined) {
        return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "type-hint" };
      }
      if (clsHits.some((c) => c.opaqueSupers)) return EXTERNAL_RESULT;
    }
  }

  return nameMatch(state, ref, true);
}
