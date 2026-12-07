import type { ResolvedRef } from "@repoatlas/plugin-api";
import { isStoplisted, nameMatchCandidates } from "@repoatlas/plugin-api";
import type { FileExtraction, RawReference } from "@repoatlas/schema";
import { symbolId } from "@repoatlas/schema";
import type { PhpMethodInfo, PhpTypeInfo } from "./model.ts";
import { externalKeyForPhp, PHP_BUILTIN_FUNCTIONS, PHP_STOPLIST } from "./php-names.ts";
import {
  type FileScope,
  hierarchyOf,
  lookupPhpType,
  type ResolveState,
  supersOf,
} from "./scope.ts";

export const EXTERNAL_RESULT: ResolvedRef = { targets: [], unresolved: true, reason: "external" };
export const NO_CANDIDATE: ResolvedRef = { targets: [], unresolved: true, reason: "no-candidate" };

function enclosingClass(
  state: ResolveState,
  extraction: FileExtraction,
  fromLocalId: string | undefined,
): PhpTypeInfo | undefined {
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

function findMethod(
  state: ResolveState,
  cls: PhpTypeInfo,
  name: string,
): PhpMethodInfo | undefined {
  for (const c of hierarchyOf(state, cls)) {
    const m = c.methods.get(name);
    if (m !== undefined) return m;
  }
  return undefined;
}

function joinPhpName(receiver: string | undefined, name: string): string {
  if (receiver === undefined) return name;
  if (receiver === "\\") return `\\${name}`;
  return `${receiver}\\${name}`;
}

function nameMatch(state: ResolveState, ref: RawReference, hasReceiver: boolean): ResolvedRef {
  const candidates = nameMatchCandidates(state.index, ref.name, "php", hasReceiver, PHP_STOPLIST);
  if (candidates.length > 0) {
    return {
      targets: candidates
        .map((n) => ({ nodeId: n.id, confidence: "name-match" as const }))
        .sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0)),
      step: "name-match",
    };
  }
  const anyCallable = (state.index.byShortName.get(ref.name) ?? []).some(
    (n) => n.language === "php" && (n.kind === "function" || n.kind === "method"),
  );
  const stoplisted = isStoplisted(ref.name, PHP_STOPLIST);
  return {
    targets: [],
    unresolved: true,
    reason: anyCallable && !stoplisted ? "ambiguous" : "no-candidate",
  };
}

function resolveMemberPropertyChain(
  state: ResolveState,
  scope: FileScope,
  ns: string,
  receiverText: string,
  ownClass: PhpTypeInfo | undefined,
  localTypes: ReadonlyMap<string, string>,
): PhpTypeInfo | "external" | undefined {
  const parts = receiverText
    .replace(/\?->/g, "->")
    .split("->")
    .map((p) => p.trim());
  const first = parts[0];
  if (first === undefined || first === "") return undefined;

  let cur: PhpTypeInfo | undefined;
  if (first === "$this") {
    cur = ownClass;
  } else {
    const localType = localTypes.get(first);
    if (localType !== undefined) {
      const hit = lookupPhpType(state, scope, ns, localType);
      if (hit.kind === "external") return "external";
      if (hit.kind === "type") cur = hit.cls;
    }
  }
  if (cur === undefined) return undefined;

  for (const prop of parts.slice(1)) {
    let fieldType: string | undefined;
    for (const c of hierarchyOf(state, cur)) {
      fieldType = c.fields.get(prop);
      if (fieldType !== undefined) break;
    }
    if (fieldType === undefined) return undefined;
    const hit = lookupPhpType(state, scope, cur.namespace, fieldType);
    if (hit.kind === "external") return "external";
    if (hit.kind !== "type") return undefined;
    cur = hit.cls;
  }
  return cur;
}

export function resolvePhpReference(
  state: ResolveState,
  extraction: FileExtraction,
  scope: FileScope,
  ref: RawReference,
  localTypes: ReadonlyMap<string, string>,
): ResolvedRef {
  const ownClass = enclosingClass(state, extraction, ref.fromLocalId);
  const ns = ownClass?.namespace ?? scope.primaryNamespace;

  if (ref.kind === "extends" || ref.kind === "implements" || ref.kind === "type") {
    const text = joinPhpName(ref.receiver, ref.name);
    const hit = lookupPhpType(state, scope, ns, text);
    if (hit.kind === "type") {
      return { targets: [{ nodeId: hit.cls.id, confidence: "inferred" }], step: "type-name" };
    }
    if (hit.kind === "external" || scope.hasExternalUse) return EXTERNAL_RESULT;
    return NO_CANDIDATE;
  }

  if (ref.kind === "instantiate") {
    const text = joinPhpName(ref.receiver, ref.name);
    const hit = lookupPhpType(state, scope, ns, text);
    if (hit.kind === "external") return EXTERNAL_RESULT;
    if (hit.kind === "type") {
      if (hit.cls.ctor !== undefined) {
        return { targets: [{ nodeId: hit.cls.ctor.id, confidence: "inferred" }], step: "static" };
      }
      return {
        targets: [{ nodeId: hit.cls.id, confidence: "inferred" }],
        asReference: true,
        step: "type-name",
      };
    }
    return scope.hasExternalUse ? EXTERNAL_RESULT : NO_CANDIDATE;
  }

  const kind = ref.receiverKind;
  const hasReceiver = ref.receiver !== undefined || kind !== undefined;

  if (kind === "self") {
    if (ownClass === undefined) return NO_CANDIDATE;
    const m = findMethod(state, ownClass, ref.name);
    if (m !== undefined) {
      return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "self" };
    }
    return ownClass.opaqueSupers ? EXTERNAL_RESULT : NO_CANDIDATE;
  }

  if (kind === "super") {
    if (ownClass === undefined) return NO_CANDIDATE;
    for (const sup of supersOf(state, ownClass)) {
      const m = findMethod(state, sup, ref.name);
      if (m !== undefined) {
        return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "super" };
      }
    }
    return ownClass.opaqueSupers ? EXTERNAL_RESULT : NO_CANDIDATE;
  }

  // Qualified function call (`\App\Helpers\helper_fn()`, `\strlen()`, `Sub\helper_fn()`)
  const qualifiedFns = Array.isArray(extraction.meta?.["php.qualifiedFnCalls"])
    ? extraction.meta["php.qualifiedFnCalls"]
    : [];
  const isQualifiedFn =
    ref.receiver !== undefined &&
    !ref.receiver.startsWith("$") &&
    !ref.receiver.includes("->") &&
    (qualifiedFns.includes(`${ref.line}:${ref.receiver}:${ref.name}`) ||
      (ref.receiver.includes("\\") && ref.name.charAt(0) === ref.name.charAt(0).toLowerCase()));

  if (isQualifiedFn && ref.receiver !== undefined) {
    if (ref.receiver.startsWith("\\")) {
      const prefix = ref.receiver.replace(/^\\+|\\+$/g, "");
      const fqn = prefix === "" ? ref.name : `${prefix}\\${ref.name}`;
      const fn = state.model.fnsByFqn.get(fqn);
      if (fn !== undefined) {
        return { targets: [{ nodeId: fn.id, confidence: "inferred" }], step: "binding" };
      }
      if (prefix === "" && PHP_BUILTIN_FUNCTIONS.has(ref.name)) return EXTERNAL_RESULT;
      const ext = externalKeyForPhp(fqn, state.requirePackages);
      return ext !== undefined || scope.hasExternalUse ? EXTERNAL_RESULT : NO_CANDIDATE;
    }
    const segs = ref.receiver.split("\\");
    const alias = scope.aliases.get(segs[0] ?? "");
    if (alias !== undefined) {
      if (alias.target.kind === "external") return EXTERNAL_RESULT;
      if (alias.target.kind === "namespace") {
        const tail = segs.slice(1).join("\\");
        const aliasedFqn =
          tail === ""
            ? `${alias.target.ns}\\${ref.name}`
            : `${alias.target.ns}\\${tail}\\${ref.name}`;
        const hit = state.model.fnsByFqn.get(aliasedFqn);
        if (hit !== undefined) {
          return { targets: [{ nodeId: hit.id, confidence: "inferred" }], step: "binding" };
        }
      }
    }
    const relFqn =
      ns === "" ? `${ref.receiver}\\${ref.name}` : `${ns}\\${ref.receiver}\\${ref.name}`;
    const relHit = state.model.fnsByFqn.get(relFqn);
    if (relHit !== undefined) {
      return { targets: [{ nodeId: relHit.id, confidence: "inferred" }], step: "same-scope" };
    }
    const ext = externalKeyForPhp(relFqn, state.requirePackages);
    return ext !== undefined || scope.hasExternalUse ? EXTERNAL_RESULT : NO_CANDIDATE;
  }

  // Unqualified function call (`helper_fn()`): namespace -> use function -> builtin -> global -> name-match
  if (!hasReceiver) {
    const inNs = state.model.fnsByNs.get(ns)?.get(ref.name);
    if (inNs !== undefined) {
      return { targets: [{ nodeId: inNs.id, confidence: "inferred" }], step: "same-scope" };
    }
    const aliased = scope.fnAliases.get(ref.name);
    if (aliased !== undefined) {
      if ("external" in aliased) return EXTERNAL_RESULT;
      return { targets: [{ nodeId: aliased.id, confidence: "inferred" }], step: "binding" };
    }
    if (PHP_BUILTIN_FUNCTIONS.has(ref.name)) return EXTERNAL_RESULT;
    const globalFn = state.model.fnsByNs.get("")?.get(ref.name);
    if (globalFn !== undefined) {
      return { targets: [{ nodeId: globalFn.id, confidence: "inferred" }], step: "same-scope" };
    }
    return nameMatch(state, ref, false);
  }

  // Static class call (`User::create()` or `\App\Models\User::create()`)
  if (ref.receiver !== undefined && !ref.receiver.startsWith("$") && !ref.receiver.includes("->")) {
    const clsHit = lookupPhpType(state, scope, ns, ref.receiver);
    if (clsHit.kind === "external") return EXTERNAL_RESULT;
    if (clsHit.kind === "type") {
      const m = findMethod(state, clsHit.cls, ref.name);
      if (m !== undefined) {
        return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "static" };
      }
      return clsHit.cls.opaqueSupers ? EXTERNAL_RESULT : NO_CANDIDATE;
    }
  }

  // Variable with receiverTypeHint (`$u->save()`)
  if (ref.receiverTypeHint !== undefined) {
    const clsHit = lookupPhpType(state, scope, ns, ref.receiverTypeHint);
    if (clsHit.kind === "external") return EXTERNAL_RESULT;
    if (clsHit.kind === "type") {
      const m = findMethod(state, clsHit.cls, ref.name);
      if (m !== undefined) {
        return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "type-hint" };
      }
      if (clsHit.cls.opaqueSupers) return EXTERNAL_RESULT;
    }
  }

  // Property chain (`$this->user->save()`)
  if (ref.receiver?.includes("->")) {
    const chainType = resolveMemberPropertyChain(
      state,
      scope,
      ns,
      ref.receiver,
      ownClass,
      localTypes,
    );
    if (chainType === "external") return EXTERNAL_RESULT;
    if (chainType !== undefined) {
      const m = findMethod(state, chainType, ref.name);
      if (m !== undefined) {
        return { targets: [{ nodeId: m.id, confidence: "inferred" }], step: "type-hint" };
      }
      if (chainType.opaqueSupers) return EXTERNAL_RESULT;
    }
  }

  return nameMatch(state, ref, true);
}
