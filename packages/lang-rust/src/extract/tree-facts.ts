import type { SyntaxNode } from "@repoatlas/treesitter";
import { removeWhitespace, splitRustPath, unwrapRustType } from "./type-names.ts";

export interface RustModDecl {
  name: string;
  line: number;
  isInline: boolean;
  pathAttr?: string;
  /** Enclosing inline module chain at declaration site. */
  modPath: string[];
}

export interface RustUseFact {
  line: number;
  path: string[];
  alias?: string;
  isWildcard: boolean;
  isPub: boolean;
  /** Enclosing inline module chain where `use` appeared. */
  modPath: string[];
}

export interface RustImplFact {
  implKey: string;
  typeText: string;
  typeName: string;
  traitText?: string;
  traitName?: string;
  line: number;
  startIndex: number;
  endIndex: number;
  modPath: string[];
}

export interface RustDefFacts {
  name: string;
  nodeType: string;
  startLine: number;
  startIndex: number;
  endIndex: number;
  modPath: string[];
  visibility: "public" | "internal" | "private";
  isStatic: boolean;
  isAsync: boolean;
  rustKind: string | undefined;
  returns: string | undefined;
  fields: Record<string, string>;
  implKey: string | undefined;
  implTypeName: string | undefined;
  isTest: boolean;
}

export interface RustTypeRefDraft {
  line: number;
  startIndex: number;
  receiver: string | undefined;
  name: string;
}

export interface RustFileFacts {
  mods: RustModDecl[];
  uses: RustUseFact[];
  impls: RustImplFact[];
  defs: RustDefFacts[];
  typeRefs: RustTypeRefDraft[];
  localTypes: Array<{ startIndex: number; name: string; type: string }>;
}

function hasCfgTestAttr(attrs: readonly SyntaxNode[]): boolean {
  for (const attr of attrs) {
    const t = removeWhitespace(attr.text);
    if (t === "#[test]" || t === "#[tokio::test]" || t === "#[async_std::test]") return true;
    if (t.includes("cfg(test)") || t.includes("cfg(all(test")) return true;
  }
  return false;
}

function pathAttrValue(attrs: readonly SyntaxNode[]): string | undefined {
  for (const attr of attrs) {
    const inner = attr.namedChildren.find((c) => c.type === "attribute");
    if (inner === undefined) continue;
    const id = inner.namedChildren.find((c) => c.type === "identifier");
    if (id?.text !== "path") continue;
    const str = inner.namedChildren.find((c) => c.type === "string_literal");
    if (str !== undefined) return str.text.slice(1, -1);
  }
  return undefined;
}

function visibilityOf(node: SyntaxNode): "public" | "internal" | "private" {
  const vis = node.namedChildren.find((c) => c.type === "visibility_modifier");
  if (vis === undefined) return "private";
  const text = removeWhitespace(vis.text);
  if (text === "pub") return "public";
  return "internal";
}

function collectStructFields(node: SyntaxNode): Record<string, string> {
  const fields: Record<string, string> = {};
  const body = node.childForFieldName("body");
  if (body?.type !== "field_declaration_list") return fields;
  for (const child of body.namedChildren) {
    if (child.type !== "field_declaration") continue;
    const name = child.childForFieldName("name")?.text;
    const t = unwrapRustType(child.childForFieldName("type"));
    if (name !== undefined && t !== undefined) fields[name] = t;
  }
  return fields;
}

function flattenUseArg(
  arg: SyntaxNode,
  prefix: string[],
  line: number,
  isPub: boolean,
  modPath: string[],
  out: RustUseFact[],
): void {
  switch (arg.type) {
    case "identifier":
    case "crate":
    case "super":
    case "self":
    case "metavariable":
      out.push({ line, path: [...prefix, arg.text], isWildcard: false, isPub, modPath });
      return;
    case "scoped_identifier": {
      const segs = removeWhitespace(arg.text)
        .split("::")
        .filter((s) => s !== "");
      if (segs.length > 0) {
        out.push({ line, path: [...prefix, ...segs], isWildcard: false, isPub, modPath });
      }
      return;
    }
    case "use_as_clause": {
      const pathNode = arg.childForFieldName("path");
      const alias = arg.childForFieldName("alias")?.text;
      if (pathNode === null) return;
      const segs = removeWhitespace(pathNode.text)
        .split("::")
        .filter((s) => s !== "");
      if (segs.length > 0) {
        const fact: RustUseFact = {
          line,
          path: [...prefix, ...segs],
          isWildcard: false,
          isPub,
          modPath,
        };
        if (alias !== undefined) fact.alias = alias;
        out.push(fact);
      }
      return;
    }
    case "use_wildcard": {
      const inner = arg.namedChildren[0];
      const segs =
        inner === undefined
          ? []
          : removeWhitespace(inner.text)
              .split("::")
              .filter((s) => s !== "");
      out.push({ line, path: [...prefix, ...segs], isWildcard: true, isPub, modPath });
      return;
    }
    case "scoped_use_list": {
      const pathNode = arg.childForFieldName("path");
      const listNode = arg.childForFieldName("list");
      const segs =
        pathNode === null
          ? []
          : removeWhitespace(pathNode.text)
              .split("::")
              .filter((s) => s !== "");
      if (listNode !== null) {
        for (const child of listNode.namedChildren) {
          if (child.type === "self") {
            out.push({ line, path: [...prefix, ...segs], isWildcard: false, isPub, modPath });
          } else {
            flattenUseArg(child, [...prefix, ...segs], line, isPub, modPath, out);
          }
        }
      }
      return;
    }
    case "use_list": {
      for (const child of arg.namedChildren) {
        flattenUseArg(child, prefix, line, isPub, modPath, out);
      }
      return;
    }
    default:
      break;
  }
}

function collectTypeRefsInSubtree(node: SyntaxNode, out: RustTypeRefDraft[]): void {
  const stack: SyntaxNode[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop() as SyntaxNode;
    if (cur.type === "type_identifier" || cur.type === "scoped_type_identifier") {
      const raw = removeWhitespace(cur.text);
      if (raw !== "Self" && !raw.startsWith("Self::")) {
        const split = splitRustPath(raw);
        if (split.name !== "") {
          out.push({
            line: cur.startPosition.row + 1,
            startIndex: cur.startIndex,
            receiver: split.receiver,
            name: split.name,
          });
        }
      }
      if (cur.type === "scoped_type_identifier") continue;
    }
    for (let i = cur.namedChildCount - 1; i >= 0; i--) {
      const c = cur.namedChild(i);
      if (c !== null) stack.push(c);
    }
  }
}

export function collectRustFacts(root: SyntaxNode): RustFileFacts {
  const mods: RustModDecl[] = [];
  const uses: RustUseFact[] = [];
  const impls: RustImplFact[] = [];
  const defs: RustDefFacts[] = [];
  const typeRefs: RustTypeRefDraft[] = [];
  const localTypes: Array<{ startIndex: number; name: string; type: string }> = [];

  let implSeq = 0;

  const collectLocalTypes = (block: SyntaxNode, implTypeName: string | undefined): void => {
    const stack: SyntaxNode[] = [block];
    while (stack.length > 0) {
      const cur = stack.pop() as SyntaxNode;
      if (cur.type === "let_declaration") {
        const pattern = cur.childForFieldName("pattern");
        const id =
          pattern?.type === "identifier"
            ? pattern.text
            : pattern?.type === "mut_pattern"
              ? pattern.namedChildren.find((c) => c.type === "identifier")?.text
              : undefined;
        let t = unwrapRustType(cur.childForFieldName("type"));
        if (t === undefined) {
          const val = cur.childForFieldName("value");
          if (val?.type === "struct_expression") {
            t = unwrapRustType(val.childForFieldName("name"));
          } else if (val?.type === "call_expression") {
            const fn = val.childForFieldName("function");
            if (fn?.type === "scoped_identifier") {
              const fnName = fn.childForFieldName("name")?.text;
              const p = fn.childForFieldName("path")?.text;
              if (fnName === "new" || fnName === "default" || fnName === "from") {
                t = p;
              }
            }
          }
        }
        if (t === "Self" && implTypeName !== undefined) t = implTypeName;
        if (id !== undefined && t !== undefined) {
          localTypes.push({ startIndex: cur.startIndex, name: id, type: t });
        }
      }
      for (let i = cur.namedChildCount - 1; i >= 0; i--) {
        const c = cur.namedChild(i);
        if (c !== null) stack.push(c);
      }
    }
  };

  const visitItemList = (
    container: SyntaxNode,
    modPath: string[],
    inTestMod: boolean,
    implCtx?: { key: string; typeName: string; isTrait: boolean },
  ): void => {
    let pendingAttrs: SyntaxNode[] = [];

    for (const child of container.namedChildren) {
      if (child.type === "attribute_item" || child.type === "inner_attribute_item") {
        pendingAttrs.push(child);
        continue;
      }
      const attrs = pendingAttrs;
      pendingAttrs = [];
      const attrTest = inTestMod || hasCfgTestAttr(attrs);

      if (child.type === "mod_item") {
        const name = child.childForFieldName("name")?.text;
        const body = child.childForFieldName("body");
        if (name !== undefined) {
          const pathAttr = pathAttrValue(attrs);
          mods.push({
            name,
            line: child.startPosition.row + 1,
            isInline: body !== null,
            pathAttr,
            modPath: [...modPath],
          });
          if (body !== null) {
            visitItemList(body, [...modPath, name], attrTest);
          }
        }
      } else if (child.type === "use_declaration") {
        const arg = child.childForFieldName("argument");
        const isPub = visibilityOf(child) === "public";
        if (arg !== null) {
          flattenUseArg(arg, [], child.startPosition.row + 1, isPub, [...modPath], uses);
        }
      } else if (
        child.type === "struct_item" ||
        child.type === "enum_item" ||
        child.type === "union_item" ||
        child.type === "trait_item"
      ) {
        const name = child.childForFieldName("name")?.text;
        if (name === undefined) continue;
        const kindMap: Record<string, string> = {
          struct_item: "struct",
          enum_item: "enum",
          union_item: "union",
          trait_item: "trait",
        };
        const fields = child.type === "struct_item" ? collectStructFields(child) : {};
        for (const fChild of child.childForFieldName("body")?.namedChildren ?? []) {
          if (fChild.type === "field_declaration") {
            const tNode = fChild.childForFieldName("type");
            if (tNode !== null) collectTypeRefsInSubtree(tNode, typeRefs);
          }
        }
        defs.push({
          name,
          nodeType: child.type,
          startLine: child.startPosition.row + 1,
          startIndex: child.startIndex,
          endIndex: child.endIndex,
          modPath: [...modPath],
          visibility: visibilityOf(child),
          isStatic: false,
          isAsync: false,
          rustKind: kindMap[child.type],
          returns: undefined,
          fields,
          implKey: undefined,
          implTypeName: undefined,
          isTest: attrTest,
        });
        if (child.type === "trait_item") {
          const body = child.childForFieldName("body");
          if (body !== null) {
            visitItemList(body, modPath, attrTest, {
              key: `trait:${name}`,
              typeName: name,
              isTrait: true,
            });
          }
        }
      } else if (child.type === "impl_item") {
        const typeNode = child.childForFieldName("type");
        const traitNode = child.childForFieldName("trait");
        const typeText = typeNode === null ? undefined : unwrapRustType(typeNode);
        const traitText = traitNode === null ? undefined : unwrapRustType(traitNode);
        const body = child.childForFieldName("body");
        if (typeText !== undefined && body !== null) {
          const typeName = splitRustPath(typeText).name;
          const traitName = traitText === undefined ? undefined : splitRustPath(traitText).name;
          const key = `impl:${++implSeq}`;
          impls.push({
            implKey: key,
            typeText,
            typeName,
            traitText,
            traitName,
            line: child.startPosition.row + 1,
            startIndex: child.startIndex,
            endIndex: child.endIndex,
            modPath: [...modPath],
          });
          if (typeNode !== null) collectTypeRefsInSubtree(typeNode, typeRefs);
          if (traitNode !== null) collectTypeRefsInSubtree(traitNode, typeRefs);
          visitItemList(body, modPath, attrTest, { key, typeName, isTrait: false });
        }
      } else if (child.type === "function_item" || child.type === "function_signature_item") {
        const name = child.childForFieldName("name")?.text;
        if (name === undefined) continue;
        const params = child.childForFieldName("parameters");
        const hasSelf = params?.namedChildren.some((c) => c.type === "self_parameter") ?? false;
        const modifiers =
          child.namedChildren.find((c) => c.type === "function_modifiers")?.text ?? "";
        const retNode = child.childForFieldName("return_type");
        let returns = unwrapRustType(retNode);
        if (returns === "Self" && implCtx !== undefined) returns = implCtx.typeName;
        if (params !== null) collectTypeRefsInSubtree(params, typeRefs);
        if (retNode !== null) collectTypeRefsInSubtree(retNode, typeRefs);

        for (const p of params?.namedChildren ?? []) {
          if (p.type !== "parameter") continue;
          const pat = p.childForFieldName("pattern");
          const pName =
            pat?.type === "identifier"
              ? pat.text
              : pat?.type === "mut_pattern"
                ? pat.namedChildren.find((c) => c.type === "identifier")?.text
                : undefined;
          let pType = unwrapRustType(p.childForFieldName("type"));
          if (pType === "Self" && implCtx !== undefined) pType = implCtx.typeName;
          if (pName !== undefined && pType !== undefined) {
            localTypes.push({ startIndex: p.startIndex, name: pName, type: pType });
          }
        }
        const body = child.childForFieldName("body");
        if (body !== null) collectLocalTypes(body, implCtx?.typeName);

        defs.push({
          name,
          nodeType: child.type,
          startLine: child.startPosition.row + 1,
          startIndex: child.startIndex,
          endIndex: child.endIndex,
          modPath: [...modPath],
          visibility: visibilityOf(child),
          isStatic: implCtx !== undefined && !hasSelf,
          isAsync: modifiers.includes("async"),
          rustKind: undefined,
          returns,
          fields: {},
          implKey: implCtx !== undefined && !implCtx.isTrait ? implCtx.key : undefined,
          implTypeName: implCtx?.typeName,
          isTest: attrTest,
        });
      }
    }
  };

  visitItemList(root, [], false);
  return { mods, uses, impls, defs, typeRefs, localTypes };
}
