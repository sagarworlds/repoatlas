import type { SyntaxNode } from "@repoatlas/treesitter";

const COMMENT_TYPES = new Set(["comment"]);

function modifierKeywords(node: SyntaxNode): string[] {
  return node.namedChildren.filter((c) => c.type === "modifier").map((c) => c.text);
}

function parameterList(params: SyntaxNode | null): string {
  if (params === null) return "";
  const parts = params.namedChildren.filter((c) => !COMMENT_TYPES.has(c.type)).map((c) => c.text);
  return `(${parts.join(", ")})`;
}

function joinParts(parts: (string | undefined)[]): string {
  return parts.filter((p) => p !== undefined && p !== "").join(" ");
}

function typeSignature(node: SyntaxNode, name: string): string | undefined {
  const typeParams = node.childForFieldName("type_parameters")?.text ?? "";
  const head = `${name}${typeParams}`;
  const bases = node.namedChildren.find((c) => c.type === "base_list")?.text;
  switch (node.type) {
    case "class_declaration":
      return joinParts(["class", head, bases]);
    case "struct_declaration":
      return joinParts(["struct", head, bases]);
    case "interface_declaration":
      return joinParts(["interface", head, bases]);
    case "enum_declaration":
      return joinParts(["enum", head, bases]);
    case "record_declaration": {
      const params = node.namedChildren.find((c) => c.type === "parameter_list") ?? null;
      return joinParts([`record ${head}${parameterList(params)}`, bases]);
    }
    default:
      return undefined;
  }
}

/**
 * One-line signature without the body:
 *   method:      `public async Task<User> GetUserAsync(int id)`
 *   constructor: `public UserService(UserRepo repo)`
 *   class:       `class UserService : BaseService, IUserService`
 */
export function csharpSignature(node: SyntaxNode): string | undefined {
  const name = node.childForFieldName("name")?.text;
  if (name === undefined) return undefined;
  if (node.type === "method_declaration" || node.type === "constructor_declaration") {
    const returns =
      node.type === "method_declaration" ? node.childForFieldName("returns")?.text : undefined;
    const typeParams =
      node.type === "method_declaration"
        ? node.childForFieldName("type_parameters")?.text
        : undefined;
    const call = `${name}${typeParams ?? ""}${parameterList(node.childForFieldName("parameters"))}`;
    return joinParts([...modifierKeywords(node), returns, call]);
  }
  return typeSignature(node, name);
}
