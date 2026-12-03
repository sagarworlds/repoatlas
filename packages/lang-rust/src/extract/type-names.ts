import type { SyntaxNode } from "@repoatlas/treesitter";

export const RUST_PRIMITIVES: ReadonlySet<string> = new Set([
  "bool",
  "char",
  "str",
  "u8",
  "u16",
  "u32",
  "u64",
  "u128",
  "usize",
  "i8",
  "i16",
  "i32",
  "i64",
  "i128",
  "isize",
  "f32",
  "f64",
]);

const WRAPPER_TYPES: ReadonlySet<string> = new Set([
  "Box",
  "Arc",
  "Rc",
  "Weak",
  "Option",
  "Result",
  "Cell",
  "RefCell",
  "Ref",
  "RefMut",
  "Mutex",
  "RwLock",
  "Pin",
]);

export function removeWhitespace(text: string): string {
  return text.replace(/\s+/g, "");
}

/** Extracts the core named type path from `&T`, `Box<T>`, `Option<crate::User>`, etc. */
export function unwrapRustType(node: SyntaxNode | null): string | undefined {
  let cur = node;
  for (let depth = 0; depth < 8 && cur !== null; depth++) {
    switch (cur.type) {
      case "reference_type":
      case "pointer_type":
        cur = cur.childForFieldName("type") ?? cur.namedChildren[0] ?? null;
        continue;
      case "type_identifier":
        return cur.text;
      case "primitive_type":
        return undefined;
      case "scoped_type_identifier":
        return removeWhitespace(cur.text);
      case "generic_type": {
        const base = cur.childForFieldName("type");
        const baseName = base === null ? undefined : unwrapRustType(base);
        if (baseName !== undefined) {
          const sep = baseName.lastIndexOf("::");
          const short = sep < 0 ? baseName : baseName.slice(sep + 2);
          if (WRAPPER_TYPES.has(baseName) || WRAPPER_TYPES.has(short)) {
            const args = cur.childForFieldName("type_arguments");
            const firstArg = args?.namedChildren.find(
              (c) => c.type !== "lifetime" && c.type !== "comment",
            );
            if (firstArg !== undefined) {
              cur = firstArg;
              continue;
            }
          }
          return baseName;
        }
        return undefined;
      }
      default:
        return undefined;
    }
  }
  return undefined;
}

export function splitRustPath(pathText: string): { receiver: string | undefined; name: string } {
  const clean = removeWhitespace(pathText);
  const idx = clean.lastIndexOf("::");
  if (idx < 0) return { receiver: undefined, name: clean };
  return { receiver: clean.slice(0, idx), name: clean.slice(idx + 2) };
}
