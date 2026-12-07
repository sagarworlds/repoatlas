import type { ResolvedRef } from "@repoatlas/plugin-api";
import { isStoplisted, nameMatchCandidates } from "@repoatlas/plugin-api";
import type { FileExtraction, RawReference } from "@repoatlas/schema";
import { symbolId } from "@repoatlas/schema";
import {
  definitionModPath,
  implOwnerKey,
  type RustMethodInfo,
  type RustTypeInfo,
} from "./model.ts";
import { fileModKey, type ModuleNode } from "./modules.ts";
import { RUST_STOPLIST } from "./rust-names.ts";
import { type ResolveState, resolveRustPath } from "./scope.ts";

export const EXTERNAL_RESULT: ResolvedRef = { targets: [], unresolved: true, reason: "external" };
export const NO_CANDIDATE: ResolvedRef = { targets: [], unresolved: true, reason: "no-candidate" };

function lookupTypeInScope(
  state: ResolveState,
  mod: ModuleNode,
  pathText: string,
): { kind: "type"; type: RustTypeInfo } | { kind: "external" } | { kind: "unknown" } {
  const segs = pathText.split("::").filter((s) => s !== "");
  const res = resolveRustPath(state, mod, segs);
  if (res?.kind === "external") return { kind: "external" };
  if (res?.kind === "item" && "methods" in res.item) return { kind: "type", type: res.item };
  // Fall back to unique type by short name in repo if single segment
  if (segs.length === 1 && segs[0] !== undefined) {
    const candidates = state.model.byShortType.get(segs[0]) ?? [];
    if (candidates.length === 1 && candidates[0] !== undefined) {
      return { kind: "type", type: candidates[0] };
    }
  }
  return { kind: "unknown" };
}

function findMethodOnType(type: RustTypeInfo, name: string): RustMethodInfo | undefined {
  return type.methods.get(name)?.[0];
}

function enclosingImplType(
  state: ResolveState,
  extraction: FileExtraction,
  fromLocalId: string | undefined,
): RustTypeInfo | undefined {
  if (fromLocalId === undefined) return undefined;
  const def = extraction.definitions.find((d) => d.localId === fromLocalId);
  if (def === undefined) return undefined;
  const implKey =
    typeof def.meta?.["rust.implKey"] === "string" ? def.meta["rust.implKey"] : undefined;
  if (implKey !== undefined) return state.implOwners.get(implOwnerKey(extraction.file, implKey));
  if (def.parentLocalId !== undefined) {
    return state.model.byId.get(symbolId(extraction.file, def.parentLocalId));
  }
  return undefined;
}

function nameMatch(state: ResolveState, ref: RawReference, hasReceiver: boolean): ResolvedRef {
  const candidates = nameMatchCandidates(state.index, ref.name, "rust", hasReceiver, RUST_STOPLIST);
  if (candidates.length > 0) {
    return {
      targets: candidates
        .map((n) => ({ nodeId: n.id, confidence: "name-match" as const }))
        .sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0)),
      step: "name-match",
    };
  }
  const anyCallable = (state.index.byShortName.get(ref.name) ?? []).some(
    (n) => n.language === "rust" && (n.kind === "function" || n.kind === "method"),
  );
  const stoplisted = isStoplisted(ref.name, RUST_STOPLIST);
  return {
    targets: [],
    unresolved: true,
    reason: anyCallable && !stoplisted ? "ambiguous" : "no-candidate",
  };
}

function resolveMemberChainType(
  state: ResolveState,
  mod: ModuleNode,
  receiverText: string,
  enclosingType: RustTypeInfo | undefined,
  localTypes: ReadonlyMap<string, string>,
): RustTypeInfo | "external" | undefined {
  const parts = receiverText.split(".").map((p) => p.trim());
  const first = parts[0];
  if (first === undefined || first === "") return undefined;

  let cur: RustTypeInfo | undefined;
  if (first === "self") {
    cur = enclosingType;
  } else {
    const localType = localTypes.get(first);
    if (localType !== undefined) {
      const hit = lookupTypeInScope(state, mod, localType);
      if (hit.kind === "external") return "external";
      if (hit.kind === "type") cur = hit.type;
    }
  }
  if (cur === undefined) return undefined;

  for (const field of parts.slice(1)) {
    const fieldType = cur.fields.get(field);
    if (fieldType === undefined) return undefined;
    const hit = lookupTypeInScope(state, mod, fieldType);
    if (hit.kind === "external") return "external";
    if (hit.kind !== "type") return undefined;
    cur = hit.type;
  }
  return cur;
}

export function resolveRustReference(
  state: ResolveState,
  extraction: FileExtraction,
  ref: RawReference,
  localTypes: ReadonlyMap<string, string>,
): ResolvedRef {
  const def =
    ref.fromLocalId === undefined
      ? undefined
      : extraction.definitions.find((d) => d.localId === ref.fromLocalId);
  const modPath = definitionModPath(def);
  const mod =
    state.tree.byFileAndMod.get(fileModKey(extraction.file, modPath)) ??
    state.tree.byFileAndMod.get(fileModKey(extraction.file, []));
  if (mod === undefined) return NO_CANDIDATE;

  const scope = state.scopes.get(fileModKey(mod.file, mod.modPath));
  const implOwner = enclosingImplType(state, extraction, ref.fromLocalId);

  if (ref.kind === "extends" || ref.kind === "implements" || ref.kind === "type") {
    const pathText = ref.receiver === undefined ? ref.name : `${ref.receiver}::${ref.name}`;
    const hit = lookupTypeInScope(state, mod, pathText);
    if (hit.kind === "type") {
      return { targets: [{ nodeId: hit.type.id, confidence: "inferred" }], step: "type-name" };
    }
    if (hit.kind === "external" || scope?.hasExternalGlob === true) return EXTERNAL_RESULT;
    // Type parameters like `T`, `E`
    if (ref.receiver === undefined && ref.name.length <= 2 && /^[A-Z]/.test(ref.name)) {
      return EXTERNAL_RESULT;
    }
    return NO_CANDIDATE;
  }

  if (ref.kind === "instantiate") {
    if ((ref.receiver === undefined && ref.name === "Self") || ref.receiver === "Self") {
      if (implOwner !== undefined) {
        return {
          targets: [{ nodeId: implOwner.id, confidence: "inferred" }],
          asReference: true,
          step: "self",
        };
      }
      return scope?.hasExternalGlob === true ? EXTERNAL_RESULT : NO_CANDIDATE;
    }
    const pathText = ref.receiver === undefined ? ref.name : `${ref.receiver}::${ref.name}`;
    const hit = lookupTypeInScope(state, mod, pathText);
    if (hit.kind === "type") {
      return {
        targets: [{ nodeId: hit.type.id, confidence: "inferred" }],
        asReference: true,
        step: "type-name",
      };
    }
    if (hit.kind === "external") return EXTERNAL_RESULT;
    return NO_CANDIDATE;
  }

  // `call` reference
  const kind = ref.receiverKind;
  const hasReceiver = ref.receiver !== undefined || kind !== undefined;

  if (kind === "self") {
    // `self.m()` or `Self::m()`
    if (implOwner === undefined) return NO_CANDIDATE;
    const method = findMethodOnType(implOwner, ref.name);
    if (method !== undefined) {
      return { targets: [{ nodeId: method.id, confidence: "inferred" }], step: "self" };
    }
    return implOwner.opaqueTraits ? EXTERNAL_RESULT : nameMatch(state, ref, true);
  }

  if (!hasReceiver) {
    // Same module item or `use` binding
    const sameMod = state.model.itemsByModule.get(fileModKey(mod.file, mod.modPath))?.get(ref.name);
    if (sameMod !== undefined && !("methods" in sameMod)) {
      return { targets: [{ nodeId: sameMod.id, confidence: "inferred" }], step: "same-scope" };
    }
    const bound = scope?.bindings.get(ref.name)?.target;
    if (bound !== undefined) {
      if (bound.kind === "external") return EXTERNAL_RESULT;
      if (bound.kind === "item" && !("methods" in bound.item)) {
        return { targets: [{ nodeId: bound.item.id, confidence: "inferred" }], step: "binding" };
      }
    }
    if (scope?.hasExternalGlob === true) return EXTERNAL_RESULT;
    return nameMatch(state, ref, false);
  }

  // Path call: `User::helper()`, `crate::models::func()`, `super::User::helper()`
  if (
    ref.receiver !== undefined &&
    (ref.receiver.includes("::") ||
      ref.receiver === "crate" ||
      ref.receiver === "super" ||
      ref.receiver === "self" ||
      /^[A-Z]/.test(ref.receiver))
  ) {
    const segs = [...ref.receiver.split("::").filter((s) => s !== ""), ref.name];
    const target = resolveRustPath(state, mod, segs);
    if (target?.kind === "external") return EXTERNAL_RESULT;
    if (target?.kind === "item" && !("methods" in target.item)) {
      return {
        targets: [{ nodeId: target.item.id, confidence: "inferred" }],
        step: "import-member",
      };
    }
    // `Type::method()` where `segs[0..-1]` resolves to `Type`
    const typeSegs = ref.receiver.split("::").filter((s) => s !== "");
    const typeTarget = resolveRustPath(state, mod, typeSegs);
    if (typeTarget?.kind === "external") return EXTERNAL_RESULT;
    if (typeTarget?.kind === "item" && "methods" in typeTarget.item) {
      const m = findMethodOnType(typeTarget.item, ref.name);
      if (m !== undefined) {
        return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "static" };
      }
      return typeTarget.item.opaqueTraits ? EXTERNAL_RESULT : NO_CANDIDATE;
    }
    if (typeTarget?.kind === "module") {
      return NO_CANDIDATE;
    }
  }

  // Receiver with `receiverTypeHint` (`u.validate()`)
  if (ref.receiverTypeHint !== undefined) {
    const typeText =
      ref.receiverTypeHint === "Self" && implOwner !== undefined
        ? implOwner.name
        : ref.receiverTypeHint;
    const hit = lookupTypeInScope(state, mod, typeText);
    if (hit.kind === "external") return EXTERNAL_RESULT;
    if (hit.kind === "type") {
      const m = findMethodOnType(hit.type, ref.name);
      if (m !== undefined) {
        return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "type-hint" };
      }
      if (hit.type.opaqueTraits) return EXTERNAL_RESULT;
    }
  }

  // `self.repo.find()` or `u.field.m()`
  if (ref.receiver?.includes(".")) {
    const chainType = resolveMemberChainType(state, mod, ref.receiver, implOwner, localTypes);
    if (chainType === "external") return EXTERNAL_RESULT;
    if (chainType !== undefined) {
      const m = findMethodOnType(chainType, ref.name);
      if (m !== undefined) {
        return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "type-hint" };
      }
      if (chainType.opaqueTraits) return EXTERNAL_RESULT;
    }
  }

  if (RUST_STOPLIST.has(ref.name)) return EXTERNAL_RESULT;
  return nameMatch(state, ref, true);
}
