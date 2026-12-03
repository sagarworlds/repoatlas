import type { SyntaxNode } from "@repoatlas/treesitter";

export function removeWhitespace(text: string): string {
  return text.replace(/\s+/g, "");
}

/** C# built-in keyword types (`int`, `string`, `bool`, `void`, `object`, `dynamic`, ...). */
export const PREDEFINED_TYPES: ReadonlySet<string> = new Set([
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
  "object",
  "string",
  "void",
  "dynamic",
]);

export function isVarType(node: SyntaxNode | null): boolean {
  return node !== null && node.type === "implicit_type";
}

/**
 * Unwraps nullable (`Foo?`), pointer (`Foo*`), array (`Foo[]`), and `global::` wrappers
 * down to the core named type node (`identifier`, `qualified_name`, `generic_name`, etc.).
 */
export function unwrapTypeNode(node: SyntaxNode | null): SyntaxNode | null {
  let cur = node;
  while (cur !== null) {
    if (cur.type === "nullable_type" || cur.type === "pointer_type" || cur.type === "ref_type") {
      cur = cur.namedChildren[0] ?? null;
      continue;
    }
    if (cur.type === "array_type") {
      cur = cur.childForFieldName("type") ?? cur.namedChildren[0] ?? null;
      continue;
    }
    if (cur.type === "scoped_type") {
      cur = cur.namedChildren[0] ?? null;
      continue;
    }
    if (cur.type === "alias_qualified_name") {
      cur = cur.childForFieldName("name") ?? cur.namedChildren[1] ?? cur.namedChildren[0] ?? null;
      continue;
    }
    break;
  }
  return cur;
}

/** Strips generic type arguments (`List<User>` -> `List`, `App.Models.User<int>` -> `App.Models.User`). */
export function stripGenerics(node: SyntaxNode | null): string | undefined {
  const core = unwrapTypeNode(node);
  if (core === null) return undefined;
  switch (core.type) {
    case "identifier":
      return core.text;
    case "predefined_type":
      return core.text;
    case "generic_name": {
      const id = core.namedChildren.find((c) => c.type === "identifier");
      return id?.text;
    }
    case "qualified_name": {
      const qual = stripGenerics(core.childForFieldName("qualifier"));
      const name = stripGenerics(core.childForFieldName("name"));
      if (name === undefined) return undefined;
      return qual === undefined ? name : `${qual}.${name}`;
    }
    default:
      return undefined;
  }
}

/**
 * Normalised type key for overload matching, field types, and return types.
 * Returns `"?"` for complex/unknown types (tuples, function pointers, `var`, etc.).
 */
export function typeKey(node: SyntaxNode | null): string {
  if (node === null) return "?";
  if (node.type === "implicit_type") return "?";
  if (node.type === "predefined_type") return node.text;
  if (node.type === "nullable_type") return typeKey(node.namedChildren[0] ?? null);
  if (node.type === "array_type") {
    const base = typeKey(node.childForFieldName("type") ?? node.namedChildren[0] ?? null);
    const ranks = node.namedChildren.filter((c) => c.type === "array_rank_specifier").length || 1;
    return base === "?" ? "?" : `${base}${"[]".repeat(ranks)}`;
  }
  const stripped = stripGenerics(node);
  return stripped ?? "?";
}

/** Type name suitable for `receiverTypeHint` (excludes primitives, arrays, `var`, `void`, `object`). */
export function typeHint(node: SyntaxNode | null): string | undefined {
  if (node === null) return undefined;
  const unwrapped = node.type === "nullable_type" ? (node.namedChildren[0] ?? null) : node;
  if (unwrapped === null || unwrapped.type === "array_type" || unwrapped.type === "implicit_type") {
    return undefined;
  }
  const key = typeKey(unwrapped);
  if (key === "?" || PREDEFINED_TYPES.has(key)) return undefined;
  return key;
}

/** Extracts `(receiver, name)` from a named type (`A.B.Foo<T>` -> `{ receiver: "A.B", name: "Foo" }`). */
export function splitTypeRef(
  node: SyntaxNode | null,
): { receiver: string | undefined; name: string } | undefined {
  const full = typeHint(node);
  if (full === undefined) return undefined;
  const dot = full.lastIndexOf(".");
  if (dot < 0) return { receiver: undefined, name: full };
  return { receiver: full.slice(0, dot), name: full.slice(dot + 1) };
}
