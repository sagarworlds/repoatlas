import type { Confidence, RawReference } from "@repoatlas/schema";
import { compareText } from "./csharp-names.ts";
import { type MethodInfo, partialPeers, type TypeInfo } from "./model.ts";
import { hierarchyOf, type ResolveState } from "./scope.ts";

export interface MethodHit {
  methods: MethodInfo[];
  arityMismatch: boolean;
}

export interface MethodChoice {
  targets: Array<{ method: MethodInfo; confidence: Confidence }>;
}

const PRIMITIVE_TYPES: ReadonlySet<string> = new Set([
  "bool",
  "byte",
  "sbyte",
  "char",
  "decimal",
  "double",
  "float",
  "int",
  "uint",
  "nint",
  "nuint",
  "long",
  "ulong",
  "short",
  "ushort",
  "string",
  "object",
]);

const WIDENS_TO: Record<string, ReadonlySet<string>> = {
  sbyte: new Set(["short", "int", "long", "float", "double", "decimal"]),
  byte: new Set(["short", "ushort", "int", "uint", "long", "ulong", "float", "double", "decimal"]),
  short: new Set(["int", "long", "float", "double", "decimal"]),
  ushort: new Set(["int", "uint", "long", "ulong", "float", "double", "decimal"]),
  char: new Set(["ushort", "int", "uint", "long", "ulong", "float", "double", "decimal"]),
  int: new Set(["long", "float", "double", "decimal"]),
  uint: new Set(["long", "ulong", "float", "double", "decimal"]),
  long: new Set(["float", "double", "decimal"]),
  ulong: new Set(["float", "double", "decimal"]),
  float: new Set(["double"]),
};

function scoreArgument(argType: string, paramType: string): number {
  if (argType === "?" || paramType === "?") return 1;
  if (argType === paramType) return 4;
  if (argType === "null")
    return PRIMITIVE_TYPES.has(paramType) && paramType !== "string" && paramType !== "object"
      ? 0
      : 2;
  if (paramType === "object") return 2;
  const wide = WIDENS_TO[argType];
  if (wide?.has(paramType)) return 3;
  const argShort = argType.slice(argType.lastIndexOf(".") + 1);
  const paramShort = paramType.slice(paramType.lastIndexOf(".") + 1);
  if (argShort === paramShort) return 3;
  if (PRIMITIVE_TYPES.has(argType) && PRIMITIVE_TYPES.has(paramType)) return 0;
  return 1;
}

function scoreMethod(method: MethodInfo, argTypes: readonly string[]): number | undefined {
  const params = method.paramTypes;
  if (params === undefined || params.length !== argTypes.length) return 1;
  let total = 0;
  for (let i = 0; i < argTypes.length; i++) {
    const s = scoreArgument(argTypes[i] ?? "?", params[i] ?? "?");
    if (s === 0) return undefined;
    total += s;
  }
  return total;
}

export function narrowByTypes(
  methods: readonly MethodInfo[],
  argTypes: readonly string[] | undefined,
): MethodInfo[] {
  if (methods.length <= 1 || argTypes === undefined || argTypes.length === 0) return [...methods];
  let bestScore = -1;
  let winners: MethodInfo[] = [];
  for (const m of methods) {
    const score = scoreMethod(m, argTypes);
    if (score === undefined) continue;
    if (score > bestScore) {
      bestScore = score;
      winners = [m];
    } else if (score === bestScore) {
      winners.push(m);
    }
  }
  return winners.length > 0 ? winners : [...methods];
}

function filterByArity(methods: readonly MethodInfo[], argCount: number | undefined): MethodHit {
  if (argCount === undefined) return { methods: [...methods], arityMismatch: false };
  const exact = methods.filter((m) => m.params === undefined || m.params === argCount);
  if (exact.length > 0) return { methods: exact, arityMismatch: false };
  return { methods: [...methods], arityMismatch: true };
}

export function findMethods(
  state: ResolveState,
  types: readonly TypeInfo[],
  name: string,
  argCount: number | undefined,
): MethodHit | undefined {
  let fallback: MethodHit | undefined;
  const visitedTypes = new Set<string>();
  for (const root of types) {
    for (const cls of hierarchyOf(state, root)) {
      if (visitedTypes.has(cls.id)) continue;
      const combined: MethodInfo[] = [];
      const seenIds = new Set<string>();
      for (const peer of partialPeers(state.model, cls)) {
        visitedTypes.add(peer.id);
        for (const m of peer.methods.get(name) ?? []) {
          if (!seenIds.has(m.id)) {
            seenIds.add(m.id);
            combined.push(m);
          }
        }
      }
      if (combined.length === 0) continue;
      const hit = filterByArity(combined, argCount);
      if (!hit.arityMismatch) return hit;
      fallback ??= hit;
    }
  }
  return fallback;
}

export function fittingConstructors(
  ctors: readonly MethodInfo[],
  argCount: number | undefined,
): MethodInfo[] {
  if (ctors.length === 0) return [];
  if (argCount === undefined) return [...ctors];
  return ctors.filter((c) => c.params === undefined || c.params === argCount);
}

export function chooseOverload(
  methods: readonly MethodInfo[],
  argCount: number | undefined,
  arityMismatch: boolean,
): MethodChoice {
  const sorted = [...methods].sort((a, b) => compareText(a.id, b.id));
  if (sorted.length === 1 && !arityMismatch) {
    const only = sorted[0] as MethodInfo;
    return { targets: [{ method: only, confidence: "inferred" }] };
  }
  if (sorted.length <= 3) {
    return {
      targets: sorted.map((m) => ({
        method: m,
        confidence:
          argCount === undefined || sorted.length > 1 || arityMismatch ? "name-match" : "inferred",
      })),
    };
  }
  return { targets: [] };
}

export function assignCallArgs(extraction: {
  meta?: Record<string, unknown>;
  references: readonly RawReference[];
}): ReadonlyMap<RawReference, readonly string[]> {
  const map = new Map<RawReference, readonly string[]>();
  const raw = extraction.meta?.["cs.callArgs"];
  if (typeof raw !== "object" || raw === null) return map;
  const table = raw as Record<string, unknown>;
  const ordinals = new Map<string, number>();
  for (const ref of extraction.references) {
    if (ref.kind !== "call" && ref.kind !== "instantiate") continue;
    const base = `${ref.line}:${ref.name}`;
    const ord = ordinals.get(base) ?? 0;
    ordinals.set(base, ord + 1);
    const val = table[`${base}#${ord}`];
    if (Array.isArray(val)) {
      map.set(
        ref,
        val.filter((x): x is string => typeof x === "string"),
      );
    }
  }
  return map;
}
