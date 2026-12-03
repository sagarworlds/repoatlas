import type { SyntaxNode } from "@repoatlas/treesitter";

export function rubySignature(node: SyntaxNode): string | undefined {
  const name = node.childForFieldName("name")?.text;
  if (name === undefined) return undefined;
  switch (node.type) {
    case "class": {
      const sup = node.childForFieldName("superclass")?.text;
      return sup === undefined ? `class ${name}` : `class ${name} ${sup}`;
    }
    case "module":
      return `module ${name}`;
    case "method": {
      const params = node.childForFieldName("parameters")?.text ?? "";
      return `def ${name}${params}`;
    }
    case "singleton_method": {
      const obj = node.childForFieldName("object")?.text ?? "self";
      const params = node.childForFieldName("parameters")?.text ?? "";
      return `def ${obj}.${name}${params}`;
    }
    default:
      return undefined;
  }
}
