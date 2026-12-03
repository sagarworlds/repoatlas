import type { SyntaxNode } from "@repoatlas/treesitter";

function joinParts(parts: (string | undefined)[]): string {
  return parts.filter((p) => p !== undefined && p !== "").join(" ");
}

export function phpSignature(node: SyntaxNode): string | undefined {
  const name = node.childForFieldName("name")?.text;
  if (name === undefined) return undefined;
  switch (node.type) {
    case "class_declaration":
    case "enum_declaration":
    case "trait_declaration":
    case "interface_declaration": {
      const kw = node.type.slice(0, node.type.indexOf("_"));
      const base = node.namedChildren.find((c) => c.type === "base_clause")?.text;
      const iface = node.namedChildren.find((c) => c.type === "class_interface_clause")?.text;
      return joinParts([kw, name, base, iface]);
    }
    case "function_definition":
    case "method_declaration": {
      const vis = node.namedChildren.find((c) => c.type === "visibility_modifier")?.text;
      const stat = node.namedChildren.find((c) => c.type === "static_modifier")?.text;
      const params = node.childForFieldName("parameters")?.text ?? "()";
      const ret = node.childForFieldName("return_type")?.text;
      return joinParts([vis, stat, "function", `${name}${params}`, ret ? `: ${ret}` : undefined]);
    }
    default:
      return undefined;
  }
}
