import type { SyntaxNode } from "@repoatlas/treesitter";
import { extractPhpTypeName } from "../spec/receiver-type.ts";

export interface PhpUseFact {
  line: number;
  target: string;
  alias?: string;
  kind: "class" | "function" | "const";
  namespace: string;
}

export interface PhpTraitUseDraft {
  line: number;
  startIndex: number;
  receiver: string | undefined;
  name: string;
}

export interface PhpDefFacts {
  name: string;
  startLine: number;
  startIndex: number;
  endIndex: number;
  namespace: string;
  phpKind: string | undefined;
  visibility: "public" | "protected" | "private";
  isStatic: boolean;
  isConstructor: boolean;
  returns: string | undefined;
  fields: Record<string, string>;
}

export interface PhpTypeRefDraft {
  line: number;
  startIndex: number;
  receiver: string | undefined;
  name: string;
}

export interface PhpFileFacts {
  namespaces: string[];
  uses: PhpUseFact[];
  traitUses: PhpTraitUseDraft[];
  defs: PhpDefFacts[];
  typeRefs: PhpTypeRefDraft[];
  localTypes: Array<{ startIndex: number; name: string; type: string }>;
}

function normalizeNs(raw: string): string {
  return raw.replace(/\s+/g, "").replace(/^\\+|\\+$/g, "");
}

function splitPhpName(raw: string): { receiver: string | undefined; name: string } {
  const clean = raw.replace(/\s+/g, "");
  const idx = clean.lastIndexOf("\\");
  if (idx < 0) return { receiver: undefined, name: clean };
  if (idx === 0) return { receiver: "\\", name: clean.slice(1) };
  return { receiver: clean.slice(0, idx), name: clean.slice(idx + 1) };
}

function visibilityOf(node: SyntaxNode): "public" | "protected" | "private" {
  const vis = node.namedChildren.find((c) => c.type === "visibility_modifier")?.text;
  if (vis === "protected") return "protected";
  if (vis === "private") return "private";
  return "public";
}

function collectClassFields(classNode: SyntaxNode): Record<string, string> {
  const fields: Record<string, string> = {};
  const body = classNode.childForFieldName("body");
  if (body === null) return fields;
  for (const member of body.namedChildren) {
    if (member.type === "property_declaration") {
      const t = extractPhpTypeName(member.childForFieldName("type"));
      if (t === undefined) continue;
      for (const el of member.namedChildren) {
        if (el.type !== "property_element") continue;
        const propName = el
          .childForFieldName("name")
          ?.namedChildren.find((c) => c.type === "name")?.text;
        if (propName !== undefined) fields[propName] = t;
      }
    } else if (
      member.type === "method_declaration" &&
      member.childForFieldName("name")?.text === "__construct"
    ) {
      const params = member.childForFieldName("parameters");
      for (const p of params?.namedChildren ?? []) {
        if (p.type !== "property_promotion_parameter") continue;
        const t = extractPhpTypeName(p.childForFieldName("type"));
        const propName = p
          .childForFieldName("name")
          ?.namedChildren.find((c) => c.type === "name")?.text;
        if (t !== undefined && propName !== undefined) fields[propName] = t;
      }
    }
  }
  return fields;
}

function useKindOf(node: SyntaxNode, fallback: PhpUseFact["kind"]): PhpUseFact["kind"] {
  const typeNode = node.childForFieldName("type");
  if (typeNode?.type === "function") return "function";
  if (typeNode?.type === "const") return "const";
  for (const c of node.children) {
    if (!c.isNamed && c.type === "function") return "function";
    if (!c.isNamed && c.type === "const") return "const";
  }
  return fallback;
}

function parseNamespaceUse(node: SyntaxNode, ns: string, out: PhpUseFact[]): void {
  const line = node.startPosition.row + 1;
  const outerKind = useKindOf(node, "class");

  const group = node.childForFieldName("body");
  if (group?.type === "namespace_use_group") {
    const prefixNode = node.namedChildren.find((c) => c.type === "namespace_name");
    const prefix = prefixNode === undefined ? "" : normalizeNs(prefixNode.text);
    for (const clause of group.namedChildren) {
      if (clause.type !== "namespace_use_clause") continue;
      const targetNode = clause.namedChildren.find(
        (c) => c.type === "name" || c.type === "qualified_name" || c.type === "namespace_name",
      );
      if (targetNode === undefined) continue;
      const aliasNode = clause.childForFieldName("alias");
      const sub = normalizeNs(targetNode.text);
      const target = prefix === "" ? sub : `${prefix}\\${sub}`;
      const fact: PhpUseFact = {
        line,
        target,
        kind: useKindOf(clause, outerKind),
        namespace: ns,
      };
      if (aliasNode !== null) fact.alias = aliasNode.text;
      out.push(fact);
    }
    return;
  }

  for (const clause of node.namedChildren) {
    if (clause.type !== "namespace_use_clause") continue;
    const aliasNode = clause.childForFieldName("alias");
    const targetNode = clause.namedChildren.find(
      (c) =>
        c.id !== aliasNode?.id &&
        (c.type === "name" || c.type === "qualified_name" || c.type === "namespace_name"),
    );
    if (targetNode === undefined) continue;
    const fact: PhpUseFact = {
      line,
      target: normalizeNs(targetNode.text),
      kind: useKindOf(clause, outerKind),
      namespace: ns,
    };
    if (aliasNode !== null) fact.alias = aliasNode.text;
    out.push(fact);
  }
}

export function collectPhpFacts(root: SyntaxNode): PhpFileFacts {
  const namespaces: string[] = [];
  const nsSet = new Set<string>();
  const uses: PhpUseFact[] = [];
  const traitUses: PhpTraitUseDraft[] = [];
  const defs: PhpDefFacts[] = [];
  const typeRefs: PhpTypeRefDraft[] = [];
  const localTypes: Array<{ startIndex: number; name: string; type: string }> = [];

  const addNs = (ns: string): void => {
    if (ns !== "" && !nsSet.has(ns)) {
      nsSet.add(ns);
      namespaces.push(ns);
    }
  };

  const addTypeRefNode = (typeNode: SyntaxNode | null, startIndex: number): void => {
    const t = extractPhpTypeName(typeNode);
    if (t === undefined) return;
    const split = splitPhpName(t);
    if (split.name === "") return;
    typeRefs.push({
      line: (typeNode ?? root).startPosition.row + 1,
      startIndex,
      receiver: split.receiver,
      name: split.name,
    });
  };

  let currentNs = "";

  const visitNodes = (container: SyntaxNode, ns: string): void => {
    for (const child of container.namedChildren) {
      if (child.type === "namespace_definition") {
        const nameNode = child.childForFieldName("name");
        const nextNs = nameNode === null ? "" : normalizeNs(nameNode.text);
        addNs(nextNs);
        const body = child.childForFieldName("body");
        if (body !== null) {
          visitNodes(body, nextNs);
        } else {
          currentNs = nextNs;
        }
        continue;
      }

      const activeNs = ns !== "" ? ns : currentNs;

      if (child.type === "namespace_use_declaration") {
        parseNamespaceUse(child, activeNs, uses);
      } else if (
        child.type === "class_declaration" ||
        child.type === "enum_declaration" ||
        child.type === "trait_declaration" ||
        child.type === "interface_declaration"
      ) {
        const name = child.childForFieldName("name")?.text;
        if (name === undefined) continue;
        const phpKind =
          child.type === "enum_declaration"
            ? "enum"
            : child.type === "trait_declaration"
              ? "trait"
              : undefined;
        defs.push({
          name,
          startLine: child.startPosition.row + 1,
          startIndex: child.startIndex,
          endIndex: child.endIndex,
          namespace: activeNs,
          phpKind,
          visibility: "public",
          isStatic: false,
          isConstructor: false,
          returns: undefined,
          fields: collectClassFields(child),
        });
        const body = child.childForFieldName("body");
        if (body !== null) {
          for (const member of body.namedChildren) {
            if (member.type === "use_declaration") {
              for (const tNode of member.namedChildren) {
                if (tNode.type === "name" || tNode.type === "qualified_name") {
                  const split = splitPhpName(tNode.text);
                  if (split.name !== "") {
                    traitUses.push({
                      line: tNode.startPosition.row + 1,
                      startIndex: member.startIndex,
                      receiver: split.receiver,
                      name: split.name,
                    });
                  }
                }
              }
            } else if (member.type === "property_declaration") {
              addTypeRefNode(member.childForFieldName("type"), member.startIndex);
            } else if (member.type === "method_declaration") {
              const mName = member.childForFieldName("name")?.text;
              if (mName === undefined) continue;
              const params = member.childForFieldName("parameters");
              for (const p of params?.namedChildren ?? []) {
                const pType = p.childForFieldName("type");
                const pVar = p.childForFieldName("name");
                addTypeRefNode(pType, p.startIndex);
                const tName = extractPhpTypeName(pType);
                if (pVar !== null && tName !== undefined) {
                  localTypes.push({ startIndex: p.startIndex, name: pVar.text, type: tName });
                }
              }
              const retNode = member.childForFieldName("return_type");
              addTypeRefNode(retNode, member.startIndex);
              defs.push({
                name: mName,
                startLine: member.startPosition.row + 1,
                startIndex: member.startIndex,
                endIndex: member.endIndex,
                namespace: activeNs,
                phpKind: undefined,
                visibility: visibilityOf(member),
                isStatic: member.namedChildren.some((c) => c.type === "static_modifier"),
                isConstructor: mName === "__construct",
                returns: extractPhpTypeName(retNode),
                fields: {},
              });
            }
          }
        }
      } else if (child.type === "function_definition") {
        const fName = child.childForFieldName("name")?.text;
        if (fName === undefined) continue;
        const params = child.childForFieldName("parameters");
        for (const p of params?.namedChildren ?? []) {
          const pType = p.childForFieldName("type");
          const pVar = p.childForFieldName("name");
          addTypeRefNode(pType, p.startIndex);
          const tName = extractPhpTypeName(pType);
          if (pVar !== null && tName !== undefined) {
            localTypes.push({ startIndex: p.startIndex, name: pVar.text, type: tName });
          }
        }
        const retNode = child.childForFieldName("return_type");
        addTypeRefNode(retNode, child.startIndex);
        defs.push({
          name: fName,
          startLine: child.startPosition.row + 1,
          startIndex: child.startIndex,
          endIndex: child.endIndex,
          namespace: activeNs,
          phpKind: undefined,
          visibility: "public",
          isStatic: false,
          isConstructor: false,
          returns: extractPhpTypeName(retNode),
          fields: {},
        });
      } else if (
        child.type === "if_statement" ||
        child.type === "else_clause" ||
        child.type === "else_if_clause" ||
        child.type === "compound_statement" ||
        child.type === "switch_statement" ||
        child.type === "case_statement" ||
        child.type === "default_statement" ||
        child.type === "colon_block"
      ) {
        visitNodes(child, activeNs);
      }
    }
  };

  visitNodes(root, "");
  return { namespaces, uses, traitUses, defs, typeRefs, localTypes };
}
