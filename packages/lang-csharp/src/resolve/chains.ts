import { externalKeyFor } from "./csharp-names.ts";
import { type MethodInfo, partialPeers, type TypeInfo } from "./model.ts";
import { findMethods } from "./overloads.ts";
import { type FileScope, hierarchyOf, lookupTypeName, type ResolveState } from "./scope.ts";

export type ChainSegment = { kind: "id"; name: string } | { kind: "call"; name: string };

export type ChainResult =
  | { kind: "types"; types: TypeInfo[] }
  | { kind: "external" }
  | { kind: "unknown" };

/** Parses `a.b(1).c` into segments. Returns undefined for unsupported expressions (indexers, lambdas). */
export function parseChain(text: string): ChainSegment[] | undefined {
  const segments: ChainSegment[] = [];
  let i = 0;
  const skipSpace = (): void => {
    while (i < text.length && /\s/.test(text.charAt(i))) i++;
  };
  while (i < text.length) {
    skipSpace();
    if (text.charAt(i) === ".") {
      i++;
      skipSpace();
    }
    const nameStart = i;
    while (i < text.length && /[A-Za-z0-9_]/.test(text.charAt(i))) i++;
    const name = text.slice(nameStart, i);
    if (name === "") return undefined;
    skipSpace();
    // Skip generic type argument lists `<...>` if present
    if (text.charAt(i) === "<") {
      let depth = 0;
      while (i < text.length) {
        const ch = text.charAt(i);
        if (ch === "<") depth++;
        else if (ch === ">") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
        i++;
      }
      if (depth !== 0) return undefined;
      skipSpace();
    }
    // Optional conditional access `?.`
    if (text.charAt(i) === "?" && text.charAt(i + 1) === ".") {
      segments.push({ kind: "id", name });
      i += 1; // leave `.` for next loop iteration
      continue;
    }
    if (text.charAt(i) === "(") {
      let depth = 0;
      let quote = "";
      while (i < text.length) {
        const ch = text.charAt(i);
        if (quote !== "") {
          if (ch === "\\" && i + 1 < text.length) {
            i += 2;
            continue;
          }
          if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === "(") {
          depth++;
        } else if (ch === ")") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
        i++;
      }
      if (depth !== 0) return undefined;
      segments.push({ kind: "call", name });
      skipSpace();
      if (text.charAt(i) === "?") i++;
    } else {
      segments.push({ kind: "id", name });
    }
  }
  return segments.length > 0 ? segments : undefined;
}

export interface ChainEnv {
  state: ResolveState;
  scope: FileScope;
  enclosingTypes: readonly TypeInfo[];
  enclosingNamespace: string;
  localTypes: ReadonlyMap<string, string>;
}

function resolveTypeResult(env: ChainEnv, typeName: string): ChainResult {
  const res = lookupTypeName(
    env.state,
    env.scope,
    env.enclosingTypes,
    env.enclosingNamespace,
    typeName,
  );
  if (res.kind === "types") return { kind: "types", types: res.types };
  if (res.kind === "external") return { kind: "external" };
  return { kind: "unknown" };
}

function fieldTypeOf(env: ChainEnv, types: readonly TypeInfo[], name: string): ChainResult {
  for (const root of types) {
    for (const cls of hierarchyOf(env.state, root)) {
      const f = cls.fields.get(name);
      if (f !== undefined) return resolveTypeResult(env, f);
    }
  }
  return { kind: "unknown" };
}

function returnTypeOf(env: ChainEnv, types: readonly TypeInfo[], name: string): ChainResult {
  const hit = findMethods(env.state, types, name, undefined);
  if (hit === undefined) return { kind: "unknown" };
  const retValues = new Set(
    hit.methods
      .map((m: MethodInfo) => m.returns)
      .filter((r): r is string => r !== undefined && r !== "?" && r !== "void"),
  );
  if (retValues.size !== 1) return { kind: "unknown" };
  const [ret] = retValues;
  return ret === undefined ? { kind: "unknown" } : resolveTypeResult(env, ret);
}

/** Resolves a chain expression (`_repo.Find(id)`, `this.Repo`, `GetUser()`) to target types. */
export function resolveChain(env: ChainEnv, exprText: string): ChainResult {
  const segs = parseChain(exprText);
  if (segs === undefined) return { kind: "unknown" };

  let current: ChainResult = { kind: "unknown" };
  let startIndex = 0;
  const first = segs[0];
  if (first === undefined) return { kind: "unknown" };

  if (first.kind === "id") {
    if (first.name === "this" && env.enclosingTypes[0] !== undefined) {
      current = { kind: "types", types: partialPeers(env.state.model, env.enclosingTypes[0]) };
      startIndex = 1;
    } else if (first.name === "base" && env.enclosingTypes[0] !== undefined) {
      // Fall back to unknown for base chains; handled by step 2 for single-level `base.M()`
      return { kind: "unknown" };
    } else {
      const local = env.localTypes.get(first.name);
      if (local !== undefined) {
        current = resolveTypeResult(env, local);
        startIndex = 1;
      } else {
        // Check fields/properties on enclosing types
        const fieldRes = fieldTypeOf(env, env.enclosingTypes, first.name);
        if (fieldRes.kind !== "unknown") {
          current = fieldRes;
          startIndex = 1;
        } else {
          // Try progressively longer type/namespace prefixes (`App.Models.User`)
          for (let end = segs.length; end >= 1; end--) {
            if (segs.slice(0, end).some((s) => s.kind !== "id")) continue;
            const prefix = segs
              .slice(0, end)
              .map((s) => s.name)
              .join(".");
            const hit = lookupTypeName(
              env.state,
              env.scope,
              env.enclosingTypes,
              env.enclosingNamespace,
              prefix,
            );
            if (hit.kind === "types") {
              current = { kind: "types", types: hit.types };
              startIndex = end;
              break;
            }
            if (hit.kind === "external") {
              return { kind: "external" };
            }
          }
          if (
            startIndex === 0 &&
            externalKeyFor(first.name, env.state.packageIds) !== undefined &&
            env.scope.aliases.has(first.name)
          ) {
            return { kind: "external" };
          }
        }
      }
    }
  } else {
    // Leading unqualified call `GetUser().Save()`
    current = returnTypeOf(env, env.enclosingTypes, first.name);
    startIndex = 1;
  }

  for (let i = startIndex; i < segs.length; i++) {
    if (current.kind !== "types") return current;
    const seg = segs[i] as ChainSegment;
    current =
      seg.kind === "id"
        ? fieldTypeOf(env, current.types, seg.name)
        : returnTypeOf(env, current.types, seg.name);
  }
  return current;
}
