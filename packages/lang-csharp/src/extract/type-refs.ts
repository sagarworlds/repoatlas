import type { SyntaxNode } from "@repoatlas/treesitter";
import { splitTypeRef } from "./type-names.ts";

export interface TypeRefDraft {
  line: number;
  startIndex: number;
  receiver: string | undefined;
  name: string;
}

const TYPE_DECLARATION_PARENTS: ReadonlySet<string> = new Set([
  "class_declaration",
  "struct_declaration",
  "record_declaration",
  "interface_declaration",
]);

function addTypeRef(
  out: TypeRefDraft[],
  node: SyntaxNode | null,
  typeParams: ReadonlySet<string>,
): void {
  if (node === null) return;
  const split = splitTypeRef(node);
  if (split !== undefined && !(split.receiver === undefined && typeParams.has(split.name))) {
    out.push({
      line: node.startPosition.row + 1,
      startIndex: node.startIndex,
      receiver: split.receiver,
      name: split.name,
    });
  }
  // Collect nested generic type arguments (e.g. List<User>, Dictionary<string, Order>).
  const core = unwrapGeneric(node);
  if (core !== null) {
    const args = core.namedChildren.find((c) => c.type === "type_argument_list");
    if (args !== undefined) {
      for (const arg of args.namedChildren) addTypeRef(out, arg, typeParams);
    }
  }
}

function unwrapGeneric(node: SyntaxNode): SyntaxNode | null {
  let cur: SyntaxNode | null = node;
  while (cur !== null && (cur.type === "nullable_type" || cur.type === "array_type")) {
    cur = cur.childForFieldName("type") ?? cur.namedChildren[0] ?? null;
  }
  if (cur !== null && cur.type === "qualified_name") {
    return cur.childForFieldName("name");
  }
  return cur;
}

function typeParamNames(node: SyntaxNode): string[] {
  const tp = node.childForFieldName("type_parameters");
  if (tp === null) return [];
  const names: string[] = [];
  for (const child of tp.namedChildren) {
    if (child.type === "type_parameter") {
      const id =
        child.childForFieldName("name") ?? child.namedChildren.find((c) => c.type === "identifier");
      if (id !== undefined && id !== null) names.push(id.text);
    }
  }
  return names;
}

function collectAttribute(out: TypeRefDraft[], attr: SyntaxNode): void {
  const nameNode = attr.childForFieldName("name");
  if (nameNode === null) return;
  const split = splitTypeRef(nameNode);
  if (split !== undefined) {
    out.push({
      line: nameNode.startPosition.row + 1,
      startIndex: nameNode.startIndex,
      receiver: split.receiver,
      name: split.name,
    });
  }
}

/**
 * Iterative walk collecting `type` references (fields, properties, parameters, returns,
 * locals, casts, `is`/`as`, `typeof`, generic type args, attributes), excluding type
 * parameters in scope and `base_list` / `new Foo()` (handled by `references.scm`).
 */
export function collectTypeRefs(root: SyntaxNode): TypeRefDraft[] {
  const out: TypeRefDraft[] = [];
  const stack: Array<{ node: SyntaxNode; typeParams: ReadonlySet<string> }> = [
    { node: root, typeParams: new Set() },
  ];

  while (stack.length > 0) {
    const frame = stack.pop() as { node: SyntaxNode; typeParams: ReadonlySet<string> };
    const { node } = frame;
    let { typeParams } = frame;

    if (TYPE_DECLARATION_PARENTS.has(node.type) || node.type === "method_declaration") {
      const own = typeParamNames(node);
      if (own.length > 0) {
        const next = new Set(typeParams);
        for (const p of own) next.add(p);
        typeParams = next;
      }
    }

    switch (node.type) {
      case "property_declaration":
      case "parameter":
      case "variable_declaration":
      case "cast_expression":
      case "declaration_pattern":
      case "type_pattern":
      case "foreach_statement":
        addTypeRef(out, node.childForFieldName("type"), typeParams);
        break;
      case "method_declaration":
        addTypeRef(out, node.childForFieldName("returns"), typeParams);
        break;
      case "typeof_expression":
        addTypeRef(out, node.namedChildren[0] ?? null, typeParams);
        break;
      case "binary_expression": {
        const op = node.children.find((c) => !c.isNamed && (c.type === "as" || c.type === "is"));
        if (op !== undefined) addTypeRef(out, node.childForFieldName("right"), typeParams);
        break;
      }
      case "type_parameter_constraint": {
        for (const child of node.namedChildren) {
          if (
            child.type === "type" ||
            child.type === "identifier" ||
            child.type === "qualified_name" ||
            child.type === "generic_name"
          ) {
            addTypeRef(
              out,
              child.type === "type" ? (child.namedChildren[0] ?? null) : child,
              typeParams,
            );
          }
        }
        break;
      }
      case "attribute":
        collectAttribute(out, node);
        break;
      default:
        break;
    }

    for (let i = node.namedChildCount - 1; i >= 0; i--) {
      const child = node.namedChild(i);
      if (child !== null) stack.push({ node: child, typeParams });
    }
  }

  return out;
}
