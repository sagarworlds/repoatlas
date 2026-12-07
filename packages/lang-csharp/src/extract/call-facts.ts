import type { RawReference } from "@repoatlas/schema";
import {
  classifyReceiver,
  collapseWhitespace,
  type ScopeRules,
  type SyntaxNode,
} from "@repoatlas/treesitter";
import { isVarType, stripGenerics, typeKey } from "./type-names.ts";

export interface ExtraCallDraft {
  startIndex: number;
  reference: RawReference;
  receiverNode?: SyntaxNode;
}

export interface CSharpCallFacts {
  /** Extra calls not captured by references.scm (`constructor_initializer`, `?.`, `new()`). */
  extraRefs: ExtraCallDraft[];
  /** Argument type keys for calls, keyed by `line:name#ordinal`. */
  callArgs: Record<string, string[]>;
}

const CSHARP_SCOPES: ScopeRules = {
  containerTypes: [],
  selfNames: ["this"],
  superNames: ["base"],
};

function argumentCount(args: SyntaxNode | null): number {
  if (args === null) return 0;
  let count = 0;
  for (const child of args.namedChildren) {
    if (child.type !== "comment") count++;
  }
  return count;
}

/** Static type key of a call argument expression for overload narrowing. */
export function argTypeKey(arg: SyntaxNode): string {
  const expr = arg.type === "argument" ? (arg.namedChildren[0] ?? null) : arg;
  if (expr === null) return "?";
  switch (expr.type) {
    case "string_literal":
    case "verbatim_string_literal":
    case "raw_string_literal":
    case "interpolated_string_expression":
      return "string";
    case "character_literal":
      return "char";
    case "integer_literal": {
      const text = expr.text.toLowerCase();
      if (text.endsWith("ul") || text.endsWith("lu")) return "ulong";
      if (text.endsWith("u")) return "uint";
      if (text.endsWith("l")) return "long";
      return "int";
    }
    case "real_literal": {
      const text = expr.text.toLowerCase();
      if (text.endsWith("f")) return "float";
      if (text.endsWith("m")) return "decimal";
      return "double";
    }
    case "boolean_literal":
      return "bool";
    case "null_literal":
      return "null";
    case "object_creation_expression":
      return typeKey(expr.childForFieldName("type"));
    case "cast_expression":
      return typeKey(expr.childForFieldName("type"));
    default:
      return "?";
  }
}

function argumentTypes(args: SyntaxNode | null): string[] {
  if (args === null) return [];
  const out: string[] = [];
  for (const child of args.namedChildren) {
    if (child.type === "comment") continue;
    out.push(argTypeKey(child));
  }
  return out;
}

function recordCallArgs(
  callArgs: Record<string, string[]>,
  ordinals: Map<string, number>,
  line: number,
  name: string,
  args: SyntaxNode | null,
): void {
  const types = argumentTypes(args);
  if (types.length === 0 || types.every((t) => t === "?")) return;
  const base = `${line}:${name}`;
  const ord = ordinals.get(base) ?? 0;
  ordinals.set(base, ord + 1);
  callArgs[`${base}#${ord}`] = types;
}

function invocationName(fn: SyntaxNode): { name: string; line: number } | undefined {
  if (fn.type === "identifier") {
    return { name: fn.text, line: fn.startPosition.row + 1 };
  }
  if (fn.type === "generic_name") {
    const id = fn.namedChildren.find((c) => c.type === "identifier");
    if (id !== undefined) return { name: id.text, line: id.startPosition.row + 1 };
  }
  return undefined;
}

function targetTypeForImplicitNew(
  node: SyntaxNode,
): { receiver?: string; name: string } | undefined {
  // implicit_object_creation_expression -> (optional equals_value_clause) -> variable_declarator -> variable_declaration
  let cur = node.parent;
  if (cur?.type === "equals_value_clause") cur = cur.parent;
  if (cur?.type !== "variable_declarator") return undefined;
  const varDecl = cur.parent;
  if (varDecl?.type !== "variable_declaration") return undefined;
  const typeNode = varDecl.childForFieldName("type");
  if (typeNode === null || isVarType(typeNode)) return undefined;
  const stripped = stripGenerics(typeNode);
  if (stripped === undefined) return undefined;
  const dot = stripped.lastIndexOf(".");
  return dot < 0
    ? { name: stripped }
    : { receiver: stripped.slice(0, dot), name: stripped.slice(dot + 1) };
}

/**
 * Collects argument types for invocations/creations and synthesizes references that the
 * `.scm` query cannot capture cleanly (`: this(...)`, `: base(...)`, `u?.M()`, `new()`).
 */
export function collectCSharpCallFacts(root: SyntaxNode): CSharpCallFacts {
  const extraRefs: ExtraCallDraft[] = [];
  const callArgs: Record<string, string[]> = {};
  const ordinals = new Map<string, number>();

  const stack: SyntaxNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as SyntaxNode;

    if (node.type === "invocation_expression") {
      const fn = node.childForFieldName("function");
      const args = node.childForFieldName("arguments");
      if (fn !== null) {
        if (fn.type === "identifier" || fn.type === "generic_name") {
          const id = invocationName(fn);
          if (id !== undefined) recordCallArgs(callArgs, ordinals, id.line, id.name, args);
        } else if (fn.type === "member_access_expression") {
          const nameNode = fn.childForFieldName("name");
          const id = nameNode !== null ? invocationName(nameNode) : undefined;
          if (id !== undefined) recordCallArgs(callArgs, ordinals, id.line, id.name, args);
        } else if (fn.type === "conditional_access_expression") {
          const binding = fn.namedChildren.find((c) => c.type === "member_binding_expression");
          const nameNode = binding?.childForFieldName("name") ?? null;
          const id = nameNode !== null ? invocationName(nameNode) : undefined;
          const receiverNode = fn.childForFieldName("condition");
          if (id !== undefined && receiverNode !== null) {
            const receiverText = collapseWhitespace(receiverNode.text);
            recordCallArgs(callArgs, ordinals, id.line, id.name, args);
            extraRefs.push({
              startIndex: node.startIndex,
              receiverNode,
              reference: {
                line: id.line,
                kind: "call",
                name: id.name,
                receiver: receiverText,
                receiverKind: classifyReceiver(receiverText, receiverNode.type, CSHARP_SCOPES),
                argCount: argumentCount(args),
              },
            });
          }
        }
      }
    } else if (node.type === "object_creation_expression") {
      const typeNode = node.childForFieldName("type");
      const stripped = stripGenerics(typeNode);
      if (stripped !== undefined) {
        const short = stripped.slice(stripped.lastIndexOf(".") + 1);
        const args = node.childForFieldName("arguments");
        const line = (typeNode ?? node).startPosition.row + 1;
        recordCallArgs(callArgs, ordinals, line, short, args);
      }
    } else if (node.type === "implicit_object_creation_expression") {
      const target = targetTypeForImplicitNew(node);
      if (target !== undefined) {
        const args =
          node.childForFieldName("arguments") ??
          node.namedChildren.find((c) => c.type === "argument_list") ??
          null;
        const line = node.startPosition.row + 1;
        recordCallArgs(callArgs, ordinals, line, target.name, args);
        const ref: RawReference = {
          line,
          kind: "instantiate",
          name: target.name,
          argCount: argumentCount(args),
        };
        if (target.receiver !== undefined) {
          ref.receiver = target.receiver;
          ref.receiverKind = target.receiver.includes(".") ? "member-chain" : "identifier";
        }
        extraRefs.push({ startIndex: node.startIndex, reference: ref });
      }
    } else if (node.type === "constructor_initializer") {
      const kw = node.children.find((c) => !c.isNamed && (c.type === "this" || c.type === "base"));
      if (kw !== undefined) {
        const args =
          node.childForFieldName("arguments") ??
          node.namedChildren.find((c) => c.type === "argument_list") ??
          null;
        const line = kw.startPosition.row + 1;
        recordCallArgs(callArgs, ordinals, line, kw.type, args);
        extraRefs.push({
          startIndex: node.startIndex,
          reference: {
            line,
            kind: "call",
            name: kw.type,
            receiverKind: kw.type === "this" ? "self" : "super",
            argCount: argumentCount(args),
          },
        });
      }
    }

    for (let i = node.namedChildCount - 1; i >= 0; i--) {
      const child = node.namedChild(i);
      if (child !== null) stack.push(child);
    }
  }

  return { extraRefs, callArgs };
}
