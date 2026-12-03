import type { ReceiverTypeContext, SyntaxNode } from "@repoatlas/treesitter";

const PHP_SCALARS: ReadonlySet<string> = new Set([
  "int",
  "float",
  "string",
  "bool",
  "array",
  "callable",
  "iterable",
  "object",
  "mixed",
  "void",
  "never",
  "null",
  "false",
  "true",
  "self",
  "static",
  "parent",
]);

export function extractPhpTypeName(node: SyntaxNode | null): string | undefined {
  if (node === null) return undefined;
  let cur: SyntaxNode | null = node;
  if (cur.type === "optional_type") cur = cur.namedChildren[0] ?? null;
  if (cur === null) return undefined;
  if (cur.type === "primitive_type") return undefined;
  if (cur.type === "named_type") {
    const inner = cur.namedChildren[0] ?? null;
    if (inner === null) return undefined;
    const text = inner.text.replace(/\s+/g, "");
    return PHP_SCALARS.has(text.toLowerCase()) ? undefined : text;
  }
  if (cur.type === "name" || cur.type === "qualified_name") {
    const text = cur.text.replace(/\s+/g, "");
    return PHP_SCALARS.has(text.toLowerCase()) ? undefined : text;
  }
  return undefined;
}

interface Binding {
  hint: string | undefined;
  startIndex: number;
}

type BindingTable = Map<string, Binding[]>;

function addBinding(
  table: BindingTable,
  varName: string,
  hint: string | undefined,
  startIndex: number,
): void {
  const list = table.get(varName);
  if (list === undefined) table.set(varName, [{ hint, startIndex }]);
  else list.push({ hint, startIndex });
}

function expressionHint(value: SyntaxNode | null): string | undefined {
  if (value === null) return undefined;
  if (value.type === "object_creation_expression") {
    const typeNode = value.namedChildren.find(
      (c) => c.type === "name" || c.type === "qualified_name",
    );
    return extractPhpTypeName(typeNode ?? null);
  }
  if (value.type === "scoped_call_expression") {
    const scope = value.childForFieldName("scope");
    const name = value.childForFieldName("name")?.text;
    if (
      scope !== null &&
      (scope.type === "name" || scope.type === "qualified_name") &&
      (name === "create" ||
        name === "make" ||
        name === "from" ||
        name === "instance" ||
        name === "getInstance")
    ) {
      return extractPhpTypeName(scope);
    }
  }
  if (value.type === "parenthesized_expression") {
    return expressionHint(value.namedChildren[0] ?? null);
  }
  return undefined;
}

function addParameters(table: BindingTable, params: SyntaxNode | null): void {
  if (params === null) return;
  for (const p of params.namedChildren) {
    if (p.type !== "simple_parameter" && p.type !== "property_promotion_parameter") continue;
    const varNode = p.childForFieldName("name");
    const typeNode = p.childForFieldName("type");
    if (varNode === null) continue;
    const hint = extractPhpTypeName(typeNode);
    if (hint !== undefined) addBinding(table, varNode.text, hint, -1);
  }
}

function scanStatements(table: BindingTable, root: SyntaxNode): void {
  const stack: SyntaxNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as SyntaxNode;
    if (
      node.type === "anonymous_function_creation_expression" ||
      node.type === "arrow_function" ||
      node.type === "class_declaration"
    ) {
      continue;
    }
    if (node.type === "assignment_expression") {
      const left = node.childForFieldName("left");
      const right = node.childForFieldName("right");
      if (left?.type === "variable_name") {
        addBinding(table, left.text, expressionHint(right), node.startIndex);
      }
    }
    for (let i = node.namedChildCount - 1; i >= 0; i--) {
      const c = node.namedChild(i);
      if (c !== null) stack.push(c);
    }
  }
}

function buildScopeTable(scope: SyntaxNode): BindingTable | undefined {
  const table: BindingTable = new Map();
  switch (scope.type) {
    case "method_declaration":
    case "function_definition":
    case "anonymous_function_creation_expression":
    case "arrow_function": {
      addParameters(table, scope.childForFieldName("parameters"));
      const body = scope.childForFieldName("body");
      if (body !== null) scanStatements(table, body);
      return table;
    }
    case "program":
      scanStatements(table, scope);
      return table;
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

export function inferPhpReceiverType(ctx: ReceiverTypeContext): string | undefined {
  const recv = ctx.receiverNode;
  if (recv.type === "object_creation_expression") {
    return expressionHint(recv);
  }
  if (recv.type === "variable_name") {
    let cur: SyntaxNode | null = ctx.referenceNode;
    const refIndex = ctx.referenceNode.startIndex;
    while (cur !== null) {
      const table = getScopeTable(ctx.root, cur);
      const list = table?.get(recv.text);
      if (list !== undefined) {
        let best: Binding | undefined;
        for (const b of list) {
          if (b.startIndex < refIndex && (best === undefined || b.startIndex >= best.startIndex)) {
            best = b;
          }
        }
        if (best !== undefined) return best.hint;
      }
      cur = cur.parent;
    }
  }
  return undefined;
}
