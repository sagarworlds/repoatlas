import type { ReceiverTypeContext, SyntaxNode } from "@repoatlas/treesitter";
import { isVarType, typeHint, typeKey } from "../extract/type-names.ts";

interface Binding {
  hint: string | undefined;
  full: string;
  /** Declaration byte offset; -1 for fields, properties, and parameters (visible in whole scope). */
  startIndex: number;
}

type BindingTable = Map<string, Binding[]>;

function addBinding(
  table: BindingTable,
  name: string,
  hint: string | undefined,
  startIndex: number,
  full: string = hint ?? "?",
): void {
  const list = table.get(name);
  if (list === undefined) table.set(name, [{ hint, full, startIndex }]);
  else list.push({ hint, full, startIndex });
}

function expressionHint(value: SyntaxNode | null): string | undefined {
  if (value === null) return undefined;
  switch (value.type) {
    case "object_creation_expression":
    case "cast_expression":
      return typeHint(value.childForFieldName("type"));
    case "binary_expression": {
      const op = value.children.find((c) => !c.isNamed && c.type === "as");
      return op === undefined ? undefined : typeHint(value.childForFieldName("right"));
    }
    case "parenthesized_expression":
      return expressionHint(value.namedChildren[0] ?? null);
    default:
      return undefined;
  }
}

function declaratorInitializer(declarator: SyntaxNode): SyntaxNode | null {
  const nameId = declarator.childForFieldName("name")?.id;
  for (const child of declarator.namedChildren) {
    if (child.id === nameId || child.type === "bracketed_argument_list") continue;
    if (child.type === "equals_value_clause") return child.namedChildren[0] ?? null;
    return child;
  }
  return null;
}

function addVariableDeclaration(
  table: BindingTable,
  varDecl: SyntaxNode,
  positional: boolean,
): void {
  const typeNode = varDecl.childForFieldName("type");
  for (const declarator of varDecl.namedChildren) {
    if (declarator.type !== "variable_declarator") continue;
    const name = declarator.childForFieldName("name");
    if (name === null) continue;
    const val = declaratorInitializer(declarator);
    const hint = isVarType(typeNode) ? expressionHint(val) : typeHint(typeNode);
    const full = isVarType(typeNode) ? (hint ?? "?") : typeKey(typeNode);
    addBinding(table, name.text, hint, positional ? declarator.startIndex : -1, full);
  }
}

function addParameters(table: BindingTable, params: SyntaxNode | null): void {
  if (params === null) return;
  for (const p of params.namedChildren) {
    if (p.type === "parameter") {
      const name = p.childForFieldName("name");
      if (name === null) continue;
      const typeNode = p.childForFieldName("type");
      addBinding(table, name.text, typeHint(typeNode), -1, typeKey(typeNode));
    } else if (p.type === "identifier") {
      addBinding(table, p.text, undefined, -1);
    }
  }
}

function collectPatternBindings(table: BindingTable, root: SyntaxNode | null): void {
  if (root === null) return;
  const stack: SyntaxNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as SyntaxNode;
    if (node.type === "lambda_expression" || node.type === "anonymous_method_expression") continue;
    if (node.type === "declaration_pattern") {
      const name = node.childForFieldName("name");
      const typeNode = node.childForFieldName("type");
      if (name !== null) {
        addBinding(table, name.text, typeHint(typeNode), node.startIndex, typeKey(typeNode));
      }
    }
    for (const child of node.namedChildren) stack.push(child);
  }
}

function addTypeMembers(table: BindingTable, typeNode: SyntaxNode): void {
  if (typeNode.type === "record_declaration") {
    addParameters(table, typeNode.namedChildren.find((c) => c.type === "parameter_list") ?? null);
  }
  const body = typeNode.childForFieldName("body");
  if (body === null) return;
  for (const member of body.namedChildren) {
    if (member.type === "field_declaration") {
      const varDecl = member.namedChildren.find((c) => c.type === "variable_declaration");
      if (varDecl !== undefined) addVariableDeclaration(table, varDecl, false);
    } else if (member.type === "property_declaration") {
      const name = member.childForFieldName("name");
      const type = member.childForFieldName("type");
      if (name !== null) addBinding(table, name.text, typeHint(type), -1, typeKey(type));
    }
  }
}

function buildScopeTable(scope: SyntaxNode): BindingTable | undefined {
  const table: BindingTable = new Map();
  switch (scope.type) {
    case "block": {
      for (const stmt of scope.namedChildren) {
        if (stmt.type === "local_declaration_statement" || stmt.type === "using_statement") {
          const varDecl = stmt.namedChildren.find((c) => c.type === "variable_declaration");
          if (varDecl !== undefined) addVariableDeclaration(table, varDecl, true);
        } else if (stmt.type === "if_statement") {
          collectPatternBindings(table, stmt.childForFieldName("condition"));
        }
      }
      return table;
    }
    case "if_statement":
      collectPatternBindings(table, scope.childForFieldName("condition"));
      return table;
    case "foreach_statement": {
      const left = scope.childForFieldName("left");
      const typeNode = scope.childForFieldName("type");
      if (left !== null && left.type === "identifier") {
        addBinding(
          table,
          left.text,
          isVarType(typeNode) ? undefined : typeHint(typeNode),
          scope.startIndex,
          typeKey(typeNode),
        );
      }
      return table;
    }
    case "using_statement": {
      const varDecl = scope.namedChildren.find((c) => c.type === "variable_declaration");
      if (varDecl !== undefined) addVariableDeclaration(table, varDecl, true);
      return table;
    }
    case "catch_clause": {
      const decl = scope.namedChildren.find((c) => c.type === "catch_declaration");
      if (decl !== undefined) {
        const name = decl.childForFieldName("name");
        const typeNode = decl.childForFieldName("type");
        if (name !== null)
          addBinding(table, name.text, typeHint(typeNode), decl.startIndex, typeKey(typeNode));
      }
      return table;
    }
    case "method_declaration":
    case "constructor_declaration":
    case "local_function_statement":
      addParameters(table, scope.childForFieldName("parameters"));
      return table;
    case "lambda_expression":
      addParameters(table, scope.childForFieldName("parameters"));
      return table;
    case "class_declaration":
    case "struct_declaration":
    case "record_declaration":
      addTypeMembers(table, scope);
      return table;
    case "compilation_unit": {
      for (const stmt of scope.namedChildren) {
        if (stmt.type === "global_statement") {
          const inner = stmt.namedChildren[0];
          if (inner?.type === "local_declaration_statement") {
            const varDecl = inner.namedChildren.find((c) => c.type === "variable_declaration");
            if (varDecl !== undefined) addVariableDeclaration(table, varDecl, true);
          }
        }
      }
      return table;
    }
    default:
      return undefined;
  }
}

const treeCache = new WeakMap<SyntaxNode, Map<number, BindingTable | null>>();

function getScopeTable(root: SyntaxNode, scope: SyntaxNode): BindingTable | undefined {
  let byId = treeCache.get(root);
  if (byId === undefined) {
    byId = new Map();
    treeCache.set(root, byId);
  }
  if (byId.has(scope.id)) return byId.get(scope.id) ?? undefined;
  const table = buildScopeTable(scope);
  byId.set(scope.id, table ?? null);
  return table;
}

/** Looks up the declared/inferred type of `name` at `refIndex`. */
export function declaredCSharpType(
  root: SyntaxNode,
  from: SyntaxNode,
  name: string,
  refIndex: number,
): Binding | undefined {
  let cur: SyntaxNode | null = from;
  while (cur !== null) {
    const table = getScopeTable(root, cur);
    const list = table?.get(name);
    if (list !== undefined) {
      let best: Binding | undefined;
      for (const b of list) {
        if (b.startIndex < refIndex && (best === undefined || b.startIndex >= best.startIndex)) {
          best = b;
        }
      }
      if (best !== undefined) return best;
    }
    cur = cur.parent;
  }
  return undefined;
}

/** Infers `receiverTypeHint` for C# call/member receivers (cached linearly per tree). */
export function inferCSharpReceiverType(ctx: ReceiverTypeContext): string | undefined {
  const recv = ctx.receiverNode;
  if (recv.type === "object_creation_expression" || recv.type === "cast_expression") {
    return typeHint(recv.childForFieldName("type"));
  }
  if (recv.type === "parenthesized_expression") {
    return expressionHint(recv.namedChildren[0] ?? null);
  }
  if (recv.type === "identifier") {
    return declaredCSharpType(ctx.root, ctx.referenceNode, recv.text, ctx.referenceNode.startIndex)
      ?.hint;
  }
  return undefined;
}
