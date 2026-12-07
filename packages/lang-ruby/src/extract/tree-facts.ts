import type { SyntaxNode } from "@repoatlas/treesitter";

export interface RubyRequireFact {
  line: number;
  kind: "require" | "require_relative";
  specifier: string;
}

export interface RubyMixinFact {
  line: number;
  startIndex: number;
  kind: "include" | "extend" | "prepend";
  receiver: string | undefined;
  name: string;
}

export interface RubySuperFact {
  line: number;
  startIndex: number;
  argCount: number;
}

export interface RubyBareCallFact {
  line: number;
  startIndex: number;
  name: string;
}

export interface RubyDefFacts {
  name: string;
  startLine: number;
  startIndex: number;
  endIndex: number;
  /** Constant path of the class/module or enclosing class/module (`Admin::UsersController`). */
  constPath: string[];
  isModule: boolean;
  isSingletonMethod: boolean;
  isConstructor: boolean;
}

export interface RubyFileFacts {
  requires: RubyRequireFact[];
  mixins: RubyMixinFact[];
  supers: RubySuperFact[];
  bareCalls: RubyBareCallFact[];
  defs: RubyDefFacts[];
}

export const RUBY_BARE_IGNORED: ReadonlySet<string> = new Set([
  "require",
  "require_relative",
  "load",
  "include",
  "extend",
  "prepend",
  "attr_reader",
  "attr_writer",
  "attr_accessor",
  "private",
  "protected",
  "public",
  "module_function",
  "puts",
  "print",
  "p",
  "pp",
  "warn",
  "raise",
  "fail",
  "throw",
  "catch",
  "loop",
  "lambda",
  "proc",
  "return",
  "yield",
  "super",
  "self",
  "true",
  "false",
  "nil",
  "__FILE__",
  "__LINE__",
  "__dir__",
  "__method__",
  "__callee__",
]);

function stripQuotes(text: string): string {
  if (text.length >= 2) {
    const q = text.charAt(0);
    if ((q === '"' || q === "'") && text.endsWith(q)) return text.slice(1, -1);
  }
  return text;
}

function splitConstPath(raw: string): string[] {
  return raw
    .replace(/\s+/g, "")
    .replace(/^::/, "")
    .split("::")
    .filter((s) => s !== "");
}

function parameterNames(params: SyntaxNode | null): Set<string> {
  const names = new Set<string>();
  if (params === null) return names;
  const stack: SyntaxNode[] = [params];
  while (stack.length > 0) {
    const n = stack.pop() as SyntaxNode;
    if (n.type === "identifier") {
      names.add(n.text);
      continue;
    }
    for (const c of n.namedChildren) stack.push(c);
  }
  return names;
}

function addAssignmentNames(left: SyntaxNode | null, assigned: Set<string>): void {
  if (left === null) return;
  const stack: SyntaxNode[] = [left];
  while (stack.length > 0) {
    const n = stack.pop() as SyntaxNode;
    if (n.type === "identifier") {
      assigned.add(n.text);
      continue;
    }
    if (
      n.type === "left_assignment_list" ||
      n.type === "rest_assignment" ||
      n.type === "destructured_left_assignment"
    ) {
      for (const c of n.namedChildren) stack.push(c);
    }
  }
}

/**
 * Walks a method (or top-level block) in document order, tracking assigned local names
 * and collecting bare `identifier` references that have NO preceding assignment/parameter.
 */
function collectBareCallsInScope(
  body: SyntaxNode,
  initialLocals: Set<string>,
  out: RubyBareCallFact[],
  supers: RubySuperFact[],
): void {
  const locals = new Set(initialLocals);

  const visit = (node: SyntaxNode): void => {
    switch (node.type) {
      case "class":
      case "module":
      case "singleton_class":
      case "method":
      case "singleton_method":
        return;
      case "assignment":
      case "operator_assignment": {
        const right = node.childForFieldName("right");
        if (right !== null) visit(right);
        addAssignmentNames(node.childForFieldName("left"), locals);
        return;
      }
      case "super": {
        supers.push({
          line: node.startPosition.row + 1,
          startIndex: node.startIndex,
          argCount: 0,
        });
        return;
      }
      case "call": {
        const recv = node.childForFieldName("receiver");
        const methodNode = node.childForFieldName("method");
        const args = node.childForFieldName("arguments");
        if (methodNode?.type === "super") {
          const argCount = args?.namedChildren.filter((c) => c.type !== "comment").length ?? 0;
          supers.push({
            line: methodNode.startPosition.row + 1,
            startIndex: node.startIndex,
            argCount,
          });
          if (args !== null) visit(args);
          return;
        }
        if (recv !== null) visit(recv);
        if (args !== null) visit(args);
        const block = node.childForFieldName("block");
        if (block !== null) visit(block);
        return;
      }
      case "block":
      case "do_block": {
        const blockParams = parameterNames(node.childForFieldName("parameters"));
        const innerLocals = new Set([...locals, ...blockParams]);
        const blockBody = node.childForFieldName("body");
        if (blockBody !== null) collectBareCallsInScope(blockBody, innerLocals, out, supers);
        return;
      }
      case "pair": {
        // Skip `key: val` hash key identifiers; only visit value
        const val = node.childForFieldName("value");
        if (val !== null) visit(val);
        return;
      }
      case "simple_symbol":
      case "hash_key_symbol":
      case "string":
      case "symbol":
        return;
      case "identifier": {
        const name = node.text;
        if (!locals.has(name) && !RUBY_BARE_IGNORED.has(name)) {
          out.push({
            line: node.startPosition.row + 1,
            startIndex: node.startIndex,
            name,
          });
        }
        return;
      }
      default:
        for (const c of node.namedChildren) visit(c);
    }
  };

  visit(body);
}

export function collectRubyFacts(root: SyntaxNode): RubyFileFacts {
  const requires: RubyRequireFact[] = [];
  const mixins: RubyMixinFact[] = [];
  const supers: RubySuperFact[] = [];
  const bareCalls: RubyBareCallFact[] = [];
  const defs: RubyDefFacts[] = [];

  const visitContainer = (node: SyntaxNode, nsPrefix: string[], inSingletonClass = false): void => {
    for (const child of node.namedChildren) {
      if (child.type === "call") {
        const recv = child.childForFieldName("receiver");
        const fn = child.childForFieldName("method")?.text;
        const args = child.childForFieldName("arguments");
        if (recv === null && (fn === "require" || fn === "require_relative") && args !== null) {
          const firstArg = args.namedChildren[0];
          if (firstArg?.type === "string") {
            const spec = stripQuotes(firstArg.text);
            if (spec !== "") {
              requires.push({ line: child.startPosition.row + 1, kind: fn, specifier: spec });
            }
          }
        } else if (
          recv === null &&
          (fn === "include" || fn === "extend" || fn === "prepend") &&
          args !== null
        ) {
          for (const arg of args.namedChildren) {
            if (arg.type === "constant" || arg.type === "scope_resolution") {
              const parts = splitConstPath(arg.text);
              const name = parts[parts.length - 1];
              if (name !== undefined) {
                mixins.push({
                  line: arg.startPosition.row + 1,
                  startIndex: child.startIndex,
                  kind: fn,
                  receiver: parts.length > 1 ? parts.slice(0, -1).join("::") : undefined,
                  name,
                });
              }
            }
          }
        }
      } else if (child.type === "class" || child.type === "module") {
        const nameNode = child.childForFieldName("name");
        if (nameNode === null) continue;
        const ownParts = splitConstPath(nameNode.text);
        const fullPath = [...nsPrefix, ...ownParts];
        const shortName = ownParts[ownParts.length - 1] ?? nameNode.text;
        defs.push({
          name: shortName,
          startLine: child.startPosition.row + 1,
          startIndex: child.startIndex,
          endIndex: child.endIndex,
          constPath: fullPath,
          isModule: child.type === "module",
          isSingletonMethod: false,
          isConstructor: false,
        });
        const body = child.childForFieldName("body");
        if (body !== null) visitContainer(body, fullPath, false);
      } else if (child.type === "singleton_class") {
        const isSelfSingleton = child.childForFieldName("value")?.type === "self";
        const body = child.childForFieldName("body");
        if (body !== null) visitContainer(body, nsPrefix, isSelfSingleton);
      } else if (child.type === "method" || child.type === "singleton_method") {
        const name = child.childForFieldName("name")?.text;
        if (name === undefined) continue;
        const isSingleton = child.type === "singleton_method" || inSingletonClass;
        defs.push({
          name,
          startLine: child.startPosition.row + 1,
          startIndex: child.startIndex,
          endIndex: child.endIndex,
          constPath: nsPrefix,
          isModule: false,
          isSingletonMethod: isSingleton,
          isConstructor: !isSingleton && name === "initialize",
        });
        const params = parameterNames(child.childForFieldName("parameters"));
        const body = child.childForFieldName("body");
        if (body !== null) collectBareCallsInScope(body, params, bareCalls, supers);
      } else if (
        child.type === "body_statement" ||
        child.type === "if" ||
        child.type === "unless" ||
        child.type === "else" ||
        child.type === "elsif" ||
        child.type === "case" ||
        child.type === "when" ||
        child.type === "begin" ||
        child.type === "then"
      ) {
        visitContainer(child, nsPrefix, inSingletonClass);
      }
    }
  };

  visitContainer(root, []);
  collectBareCallsInScope(root, new Set(), bareCalls, supers);

  return { requires, mixins, supers, bareCalls, defs };
}
