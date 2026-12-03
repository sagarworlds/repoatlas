import type { CargoDependency } from "../prepare/cargo.ts";

export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export const STD_CRATES: ReadonlySet<string> = new Set([
  "std",
  "core",
  "alloc",
  "proc_macro",
  "test",
]);

export const RUST_STOPLIST: ReadonlySet<string> = new Set([
  "clone",
  "default",
  "from",
  "into",
  "try_from",
  "try_into",
  "unwrap",
  "expect",
  "unwrap_or",
  "unwrap_or_else",
  "unwrap_or_default",
  "ok",
  "err",
  "is_some",
  "is_none",
  "is_ok",
  "is_err",
  "as_ref",
  "as_mut",
  "deref",
  "iter",
  "into_iter",
  "iter_mut",
  "collect",
  "map",
  "and_then",
  "or_else",
  "filter",
  "fold",
  "find",
  "any",
  "all",
  "len",
  "is_empty",
  "push",
  "pop",
  "insert",
  "remove",
  "get",
  "contains",
  "contains_key",
  "clear",
  "fmt",
  "drop",
  "eq",
  "ne",
  "cmp",
  "partial_cmp",
  "hash",
  "to_string",
  "to_owned",
  "as_str",
  "as_bytes",
  "chars",
  "lines",
  "split",
  "trim",
  "join",
  "new",
  "with_capacity",
  "lock",
  "read",
  "write",
  "Some",
  "None",
  "Ok",
  "Err",
]);

export function externalKeyForCrate(
  firstSegment: string,
  dependencies: ReadonlyMap<string, CargoDependency>,
): string | undefined {
  if (firstSegment === "") return undefined;
  if (STD_CRATES.has(firstSegment)) return "std";
  const dep = dependencies.get(firstSegment);
  if (dep !== undefined) return dep.packageName;
  return firstSegment;
}
