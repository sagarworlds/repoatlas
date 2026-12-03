import type { ReceiverTypeContext, SyntaxNode } from "@repoatlas/treesitter";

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

function expressionHint(value: SyntaxNode | null): string | undefined {
  if (value === null) return undefined;
  if (value.type === "call") {
    const recv = value.childForFieldName("receiver");
    const method = value.childForFieldName("method")?.text;
    if (
      recv !== null &&
      (recv.type === "constant" || recv.type === "scope_resolution") &&
      (method === "new" || method === "create" || method === "find" || method === "build")
    ) {
      return recv.text.replace(/\s+/g, "");
    }
  }
  return undefined;
}

function scanMethodBody(table: BindingTable, body: SyntaxNode): void {
  const stack: SyntaxNode[] = [body];
  while (stack.length > 0) {
    const node = stack.pop() as SyntaxNode;
    if (
      node.type === "method" ||
      node.type === "singleton_method" ||
      node.type === "class" ||
      node.type === "module"
    ) {
      continue;
    }
    if (node.type === "assignment") {
      const left = node.childForFieldName("left");
      const right = node.childForFieldName("right");
      if (left?.type === "identifier") {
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
  if (scope.type !== "method" && scope.type !== "singleton_method" && scope.type !== "program") {
    return undefined;
  }
  const table: BindingTable = new Map();
  const body = scope.type === "program" ? scope : scope.childForFieldName("body");
  if (body !== null) scanMethodBody(table, body);
  return table;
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

export function inferRubyReceiverType(ctx: ReceiverTypeContext): string | undefined {
  const recv = ctx.receiverNode;
  if (recv.type === "call") {
    return expressionHint(recv);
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
