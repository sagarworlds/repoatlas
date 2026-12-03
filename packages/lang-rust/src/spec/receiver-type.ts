import type { ReceiverTypeContext, SyntaxNode } from "@repoatlas/treesitter";
import { unwrapRustType } from "../extract/type-names.ts";

interface Binding {
  hint: string | undefined;
  startIndex: number;
}

type BindingTable = Map<string, Binding[]>;

function addBinding(
  table: BindingTable,
  name: string,
  hint: string | undefined,
  startIndex: number,
): void {
  const list = table.get(name);
  if (list === undefined) table.set(name, [{ hint, startIndex }]);
  else list.push({ hint, startIndex });
}

function enclosingImplType(node: SyntaxNode): string | undefined {
  let cur: SyntaxNode | null = node;
  while (cur !== null) {
    if (cur.type === "impl_item") {
      return unwrapRustType(cur.childForFieldName("type"));
    }
    cur = cur.parent;
  }
  return undefined;
}

function resolveSelfHint(hint: string | undefined, contextNode: SyntaxNode): string | undefined {
  if (hint !== "Self") return hint;
  return enclosingImplType(contextNode);
}

function expressionHint(value: SyntaxNode | null, contextNode: SyntaxNode): string | undefined {
  if (value === null) return undefined;
  switch (value.type) {
    case "struct_expression": {
      const t = unwrapRustType(value.childForFieldName("name"));
      return resolveSelfHint(t, contextNode);
    }
    case "call_expression": {
      const fn = value.childForFieldName("function");
      if (fn?.type === "scoped_identifier") {
        const name = fn.childForFieldName("name")?.text;
        const path = fn.childForFieldName("path");
        if (
          name === "new" ||
          name === "default" ||
          name === "from" ||
          name === "open" ||
          name === "create"
        ) {
          const pathText = path?.text;
          if (pathText === "Self") return enclosingImplType(contextNode);
          if (pathText !== undefined) {
            const sep = pathText.lastIndexOf("::");
            const tail = sep < 0 ? pathText : pathText.slice(sep + 2);
            if (/^[A-Z]/.test(tail)) return pathText;
          }
        }
      }
      return undefined;
    }
    case "reference_expression":
    case "parenthesized_expression":
      return expressionHint(value.namedChildren[0] ?? null, contextNode);
    case "try_expression":
      return expressionHint(value.namedChildren[0] ?? null, contextNode);
    default:
      return undefined;
  }
}

function addPattern(
  table: BindingTable,
  pattern: SyntaxNode | null,
  hint: string | undefined,
  startIndex: number,
): void {
  if (pattern === null) return;
  if (pattern.type === "identifier") {
    addBinding(table, pattern.text, hint, startIndex);
  } else if (pattern.type === "mut_pattern") {
    const inner = pattern.namedChildren.find((c) => c.type === "identifier") ?? null;
    if (inner !== null) addBinding(table, inner.text, hint, startIndex);
  }
}

function addLetDeclaration(table: BindingTable, stmt: SyntaxNode): void {
  const pattern = stmt.childForFieldName("pattern");
  const typeNode = stmt.childForFieldName("type");
  const valueNode = stmt.childForFieldName("value");
  const explicit = resolveSelfHint(unwrapRustType(typeNode), stmt);
  const hint = explicit ?? expressionHint(valueNode, stmt);
  addPattern(table, pattern, hint, stmt.startIndex);
}

function addParameters(table: BindingTable, params: SyntaxNode | null): void {
  if (params === null) return;
  for (const p of params.namedChildren) {
    if (p.type !== "parameter") continue;
    const pattern = p.childForFieldName("pattern");
    const hint = resolveSelfHint(unwrapRustType(p.childForFieldName("type")), p);
    addPattern(table, pattern, hint, -1);
  }
}

function buildScopeTable(scope: SyntaxNode): BindingTable | undefined {
  const table: BindingTable = new Map();
  switch (scope.type) {
    case "block": {
      for (const child of scope.namedChildren) {
        if (child.type === "let_declaration") addLetDeclaration(table, child);
      }
      return table;
    }
    case "function_item":
      addParameters(table, scope.childForFieldName("parameters"));
      return table;
    case "closure_expression":
      addParameters(table, scope.childForFieldName("parameters"));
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

export function inferRustReceiverType(ctx: ReceiverTypeContext): string | undefined {
  const recv = ctx.receiverNode;
  if (recv.type === "struct_expression") {
    return resolveSelfHint(unwrapRustType(recv.childForFieldName("name")), recv);
  }
  if (recv.type === "identifier") {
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
