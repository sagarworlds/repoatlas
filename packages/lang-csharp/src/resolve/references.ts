import type { ResolvedRef, ResolvedTarget } from "@repoatlas/plugin-api";
import { isStoplisted, nameMatchCandidates } from "@repoatlas/plugin-api";
import type { FileExtraction, RawReference } from "@repoatlas/schema";
import { resolveChain } from "./chains.ts";
import { CSHARP_STOPLIST, isCapitalised, OBJECT_METHODS } from "./csharp-names.ts";
import { type MethodInfo, partialPeers, type TypeInfo, typeChain } from "./model.ts";
import {
  chooseOverload,
  findMethods,
  fittingConstructors,
  type MethodChoice,
  narrowByTypes,
} from "./overloads.ts";
import {
  type FileScope,
  hierarchyOf,
  lookupTypeName,
  type ResolveState,
  supersOf,
  type TypeResult,
} from "./scope.ts";

export const EXTERNAL_RESULT: ResolvedRef = { targets: [], unresolved: true, reason: "external" };
export const NO_CANDIDATE: ResolvedRef = { targets: [], unresolved: true, reason: "no-candidate" };

export function typeText(ref: RawReference): string {
  return ref.receiver === undefined ? ref.name : `${ref.receiver}.${ref.name}`;
}

export function looksLikeTypeVariable(name: string): boolean {
  if (name.length === 1 && name >= "A" && name <= "Z") return true;
  if (name.length >= 2 && name.startsWith("T") && name.charAt(1) >= "A" && name.charAt(1) <= "Z") {
    return name.length <= 12; // e.g. TKey, TValue, TResult
  }
  return false;
}

function typeResultToResolved(type: TypeResult, scope: FileScope, name: string): ResolvedRef {
  if (type.kind === "types" && type.types[0] !== undefined) {
    return { targets: [{ nodeId: type.types[0].id, confidence: "inferred" }], step: "type-name" };
  }
  if (type.kind === "external") return EXTERNAL_RESULT;
  if (scope.hasExternalUsing || looksLikeTypeVariable(name)) return EXTERNAL_RESULT;
  return NO_CANDIDATE;
}

function choiceToResolved(choice: MethodChoice, step: ResolvedRef["step"]): ResolvedRef {
  if (choice.targets.length === 0) return { targets: [], unresolved: true, reason: "ambiguous" };
  const res: ResolvedRef = {
    targets: choice.targets.map((t) => ({ nodeId: t.method.id, confidence: t.confidence })),
  };
  if (step !== undefined) res.step = step;
  return res;
}

export interface RefEnv {
  state: ResolveState;
  extraction: FileExtraction;
  scope: FileScope;
  args: ReadonlyMap<RawReference, readonly string[]>;
  localTypesByOwner: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

function callIn(
  env: RefEnv,
  types: readonly TypeInfo[],
  ref: RawReference,
  step: ResolvedRef["step"],
): ResolvedRef | undefined {
  const found = findMethods(env.state, types, ref.name, ref.argCount);
  if (found === undefined) return undefined;
  const methods = found.arityMismatch
    ? found.methods
    : narrowByTypes(found.methods, env.args.get(ref));
  return choiceToResolved(chooseOverload(methods, ref.argCount, found.arityMismatch), step);
}

function mayHaveHiddenMember(state: ResolveState, cls: TypeInfo): boolean {
  return hierarchyOf(state, cls).some((c) => c.opaqueSupers);
}

function missIn(types: readonly TypeInfo[], env: RefEnv): ResolvedRef {
  for (const cls of types) {
    if (mayHaveHiddenMember(env.state, cls)) return EXTERNAL_RESULT;
  }
  return NO_CANDIDATE;
}

function nameMatch(env: RefEnv, ref: RawReference, hasReceiver: boolean): ResolvedRef {
  const index = env.state.index;
  const candidates = nameMatchCandidates(index, ref.name, "csharp", hasReceiver, CSHARP_STOPLIST);
  if (candidates.length > 0) {
    const targets: ResolvedTarget[] = candidates
      .map((n) => ({ nodeId: n.id, confidence: "name-match" as const }))
      .sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0));
    return { targets, step: "name-match" };
  }
  const anyCallable = (index.byShortName.get(ref.name) ?? []).some(
    (n) => n.language === "csharp" && n.kind === "method",
  );
  const stoplisted = isStoplisted(ref.name, CSHARP_STOPLIST);
  return {
    targets: [],
    unresolved: true,
    reason: anyCallable && !stoplisted ? "ambiguous" : "no-candidate",
  };
}

function resolveStaticUsings(env: RefEnv, ref: RawReference): ResolvedRef | undefined {
  for (const entry of env.scope.staticUsings) {
    const hit = callIn(env, entry.types, ref, "static");
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function resolveConstructorInit(
  env: RefEnv,
  ref: RawReference,
  chain: readonly TypeInfo[],
): ResolvedRef {
  const own = chain[0];
  if (own === undefined) return NO_CANDIDATE;
  const targetTypes =
    ref.name === "this" ? partialPeers(env.state.model, own) : supersOf(env.state, own);
  if (targetTypes.length === 0) {
    return ref.name === "base" && (own.opaqueSupers || ref.argCount === 0)
      ? EXTERNAL_RESULT
      : NO_CANDIDATE;
  }
  const ctors: MethodInfo[] = [];
  for (const t of targetTypes) ctors.push(...t.ctors);
  if (ctors.length === 0) {
    return ref.name === "base" && ref.argCount === 0 ? EXTERNAL_RESULT : NO_CANDIDATE;
  }
  const fitting = fittingConstructors(ctors, ref.argCount);
  const pool = fitting.length > 0 ? fitting : ctors;
  const narrowed = narrowByTypes(pool, env.args.get(ref));
  return choiceToResolved(
    chooseOverload(narrowed, ref.argCount, fitting.length === 0),
    ref.name === "this" ? "self" : "super",
  );
}

function resolveInstantiate(
  env: RefEnv,
  ref: RawReference,
  chain: readonly TypeInfo[],
  ns: string,
): ResolvedRef {
  const type = lookupTypeName(env.state, env.scope, chain, ns, typeText(ref));
  if (type.kind === "external") return EXTERNAL_RESULT;
  if (type.kind === "unknown") {
    return env.scope.hasExternalUsing ? EXTERNAL_RESULT : NO_CANDIDATE;
  }
  const ctors: MethodInfo[] = [];
  const seenCtorIds = new Set<string>();
  for (const part of type.types) {
    for (const peer of partialPeers(env.state.model, part)) {
      for (const c of peer.ctors) {
        if (!seenCtorIds.has(c.id)) {
          seenCtorIds.add(c.id);
          ctors.push(c);
        }
      }
    }
  }
  if (ctors.length > 0) {
    const fitting = fittingConstructors(ctors, ref.argCount);
    const pool = fitting.length > 0 ? fitting : ctors;
    const narrowed = narrowByTypes(pool, env.args.get(ref));
    return choiceToResolved(chooseOverload(narrowed, ref.argCount, fitting.length === 0), "static");
  }
  const primary = type.types[0];
  if (primary === undefined) return NO_CANDIDATE;
  return {
    targets: [{ nodeId: primary.id, confidence: "inferred" }],
    asReference: true,
    step: "type-name",
  };
}

function resolveCall(
  env: RefEnv,
  ref: RawReference,
  chain: readonly TypeInfo[],
  ns: string,
): ResolvedRef {
  // Constructor initializer `: this(...)` / `: base(...)`
  if (
    ref.receiver === undefined &&
    ref.argCount !== undefined &&
    (ref.name === "this" || ref.name === "base")
  ) {
    return resolveConstructorInit(env, ref, chain);
  }

  const kind = ref.receiverKind;
  const hasReceiver = ref.receiver !== undefined || kind !== undefined;
  const own = chain[0];

  if (kind === "self") {
    if (own === undefined) return NO_CANDIDATE;
    return callIn(env, [own], ref, "self") ?? missIn([own], env);
  }

  if (kind === "super") {
    if (own === undefined) return NO_CANDIDATE;
    const supers = supersOf(env.state, own);
    if (supers.length === 0) return own.opaqueSupers ? EXTERNAL_RESULT : NO_CANDIDATE;
    return callIn(env, supers, ref, "super") ?? (own.opaqueSupers ? EXTERNAL_RESULT : NO_CANDIDATE);
  }

  if (!hasReceiver) {
    if (chain.length > 0) {
      const hit = callIn(env, chain, ref, "self");
      if (hit !== undefined) return hit;
    }
    const staticHit = resolveStaticUsings(env, ref);
    if (staticHit !== undefined) return staticHit;
    if (env.scope.hasExternalStaticUsing) return EXTERNAL_RESULT;
    return nameMatch(env, ref, false);
  }

  if (ref.receiverTypeHint !== undefined) {
    const type = lookupTypeName(env.state, env.scope, chain, ns, ref.receiverTypeHint);
    if (type.kind === "external") return EXTERNAL_RESULT;
    if (type.kind === "types") {
      return callIn(env, type.types, ref, "type-hint") ?? missIn(type.types, env);
    }
  }

  if (ref.receiver !== undefined) {
    const localTypes =
      env.localTypesByOwner.get(ref.fromLocalId ?? "") ?? new Map<string, string>();
    const chainRes = resolveChain(
      {
        state: env.state,
        scope: env.scope,
        enclosingTypes: chain,
        enclosingNamespace: ns,
        localTypes,
      },
      ref.receiver,
    );
    if (chainRes.kind === "external") return EXTERNAL_RESULT;
    if (chainRes.kind === "types") {
      return callIn(env, chainRes.types, ref, "static") ?? missIn(chainRes.types, env);
    }
    if (
      env.scope.hasExternalUsing &&
      isCapitalised(ref.receiver.split(".")[0] ?? "") &&
      !env.scope.aliases.has(ref.receiver)
    ) {
      return EXTERNAL_RESULT;
    }
  }

  if (OBJECT_METHODS.has(ref.name)) return EXTERNAL_RESULT;
  return nameMatch(env, ref, true);
}

export function resolveCSharpReference(env: RefEnv, ref: RawReference): ResolvedRef {
  const chain = typeChain(env.state.model, env.extraction, ref.fromLocalId);
  const ns = chain[0]?.namespace ?? env.scope.primaryNamespace;

  if (ref.kind === "extends" || ref.kind === "implements" || ref.kind === "type") {
    const type = lookupTypeName(env.state, env.scope, chain, ns, typeText(ref));
    return typeResultToResolved(type, env.scope, ref.name);
  }
  if (ref.kind === "instantiate") {
    return resolveInstantiate(env, ref, chain, ns);
  }
  return resolveCall(env, ref, chain, ns);
}
