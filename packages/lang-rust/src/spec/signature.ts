import type { SyntaxNode } from "@repoatlas/treesitter";

function joinParts(parts: (string | undefined)[]): string {
  return parts.filter((p) => p !== undefined && p !== "").join(" ");
}

export function rustSignature(node: SyntaxNode): string | undefined {
  const name = node.childForFieldName("name")?.text;
  if (name === undefined) return undefined;
  const vis = node.namedChildren.find((c) => c.type === "visibility_modifier")?.text;
  switch (node.type) {
    case "struct_item":
      return joinParts([
        vis,
        "struct",
        `${name}${node.childForFieldName("type_parameters")?.text ?? ""}`,
      ]);
    case "enum_item":
      return joinParts([
        vis,
        "enum",
        `${name}${node.childForFieldName("type_parameters")?.text ?? ""}`,
      ]);
    case "union_item":
      return joinParts([
        vis,
        "union",
        `${name}${node.childForFieldName("type_parameters")?.text ?? ""}`,
      ]);
    case "trait_item":
      return joinParts([
        vis,
        "trait",
        `${name}${node.childForFieldName("type_parameters")?.text ?? ""}`,
        node.childForFieldName("bounds")?.text,
      ]);
    case "function_item":
    case "function_signature_item": {
      const modifiers = node.namedChildren.find((c) => c.type === "function_modifiers")?.text;
      const tp = node.childForFieldName("type_parameters")?.text ?? "";
      const params = node.childForFieldName("parameters")?.text ?? "()";
      const ret = node.childForFieldName("return_type")?.text;
      return joinParts([
        vis,
        modifiers,
        "fn",
        `${name}${tp}${params}`,
        ret ? `-> ${ret}` : undefined,
      ]);
    }
    default:
      return undefined;
  }
}
