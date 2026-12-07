import type { SyntaxNode } from "@repoatlas/treesitter";
import { PREDEFINED_TYPES, removeWhitespace, stripGenerics, typeKey } from "./type-names.ts";

export type TypeKind = "class" | "struct" | "record" | "interface" | "enum";

/** Plain data about one C# definition node. */
export interface CSharpDefFacts {
  name: string;
  startLine: number;
  startIndex: number;
  endIndex: number;
  nodeType: string;
  typeKind: TypeKind | undefined;
  /** Enclosing C# namespace ("" for global namespace). */
  namespace: string;
  modifiers: string[];
  /** Attribute names without brackets/arguments. */
  annotations: string[];
  container: TypeKind | undefined;
  isConstructor: boolean;
  paramCount: number | undefined;
  paramTypes: string[];
  returns: string | undefined;
  /** Fields and properties of a type declaration: name -> typeKey (max 200). */
  fields: Record<string, string>;
  /** Name of the nearest enclosing type (itself for a type). */
  typeName: string | undefined;
}

export interface CsUsingFact {
  line: number;
  target: string;
  alias?: string;
  isStatic: boolean;
  isGlobal: boolean;
  /** Enclosing block namespace if declared inside `namespace X { using ...; }`. */
  scopeNamespace?: string;
}

export interface CSharpFileFacts {
  namespaces: string[];
  usings: CsUsingFact[];
  defs: CSharpDefFacts[];
}

const TYPE_KINDS: Record<string, TypeKind> = {
  class_declaration: "class",
  struct_declaration: "struct",
  record_declaration: "record",
  interface_declaration: "interface",
  enum_declaration: "enum",
};

const MEMBER_NODE_TYPES: ReadonlySet<string> = new Set([
  "method_declaration",
  "constructor_declaration",
]);

const MAX_FIELDS = 200;

function modifiersOf(node: SyntaxNode): string[] {
  return node.namedChildren.filter((c) => c.type === "modifier").map((c) => c.text);
}

function attributesOf(node: SyntaxNode): string[] {
  const out: string[] = [];
  for (const child of node.namedChildren) {
    if (child.type !== "attribute_list") continue;
    for (const attr of child.namedChildren) {
      if (attr.type !== "attribute") continue;
      const nameNode = attr.childForFieldName("name");
      if (nameNode !== null) out.push(removeWhitespace(nameNode.text));
    }
  }
  return out;
}

function namespaceName(node: SyntaxNode): string {
  const nameNode = node.childForFieldName("name");
  if (nameNode === null) return "";
  return removeWhitespace(nameNode.text);
}

function joinNamespace(parent: string, child: string): string {
  if (parent === "") return child;
  if (child === "") return parent;
  return `${parent}.${child}`;
}

function parseUsing(node: SyntaxNode, scopeNamespace: string | undefined): CsUsingFact | undefined {
  let isGlobal = false;
  let isStatic = false;
  for (const child of node.children) {
    if (!child.isNamed) {
      if (child.type === "global") isGlobal = true;
      else if (child.type === "static") isStatic = true;
    }
  }
  const aliasNode = node.childForFieldName("name");
  const targetNode = node.namedChildren.find(
    (c) =>
      c.id !== aliasNode?.id &&
      (c.type === "identifier" ||
        c.type === "qualified_name" ||
        c.type === "generic_name" ||
        c.type === "alias_qualified_name"),
  );
  if (targetNode === undefined) return undefined;
  let target = removeWhitespace(targetNode.text);
  if (target.startsWith("global::")) target = target.slice("global::".length);
  const fact: CsUsingFact = {
    line: node.startPosition.row + 1,
    target,
    isStatic,
    isGlobal,
  };
  if (aliasNode !== null) fact.alias = aliasNode.text;
  if (scopeNamespace !== undefined && scopeNamespace !== "") fact.scopeNamespace = scopeNamespace;
  return fact;
}

function parameterFacts(params: SyntaxNode | null): { count: number; types: string[] } {
  const types: string[] = [];
  let count = 0;
  for (const p of params?.namedChildren ?? []) {
    if (p.type !== "parameter") continue;
    count++;
    const typeNode = p.childForFieldName("type");
    types.push(typeKey(typeNode));
  }
  return { count, types };
}

function recordFieldType(
  fields: Record<string, string>,
  name: string,
  typeNode: SyntaxNode | null,
): void {
  if (Object.keys(fields).length >= MAX_FIELDS) return;
  const stripped = stripGenerics(typeNode);
  if (stripped === undefined || PREDEFINED_TYPES.has(stripped)) return;
  fields[name] = stripped;
}

const PREPROC_BLOCKS = new Set(["preproc_if", "preproc_elif", "preproc_else"]);

function expandPreprocNodes(container: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  const walk = (node: SyntaxNode): void => {
    const cond = node.childForFieldName("condition");
    for (const child of node.namedChildren) {
      if (cond !== null && child.id === cond.id) continue;
      if (PREPROC_BLOCKS.has(child.type)) walk(child);
      else out.push(child);
    }
  };
  walk(container);
  return out;
}

function collectTypeFields(typeNode: SyntaxNode): Record<string, string> {
  const fields: Record<string, string> = {};
  if (typeNode.type === "record_declaration") {
    const params = typeNode.namedChildren.find((c) => c.type === "parameter_list");
    for (const p of params?.namedChildren ?? []) {
      if (p.type !== "parameter") continue;
      const name = p.childForFieldName("name")?.text;
      if (name !== undefined) recordFieldType(fields, name, p.childForFieldName("type"));
    }
  }
  const body = typeNode.childForFieldName("body");
  if (body === null) return fields;
  for (const member of expandPreprocNodes(body)) {
    if (member.type === "field_declaration") {
      const varDecl = member.namedChildren.find((c) => c.type === "variable_declaration");
      if (varDecl === undefined) continue;
      const t = varDecl.childForFieldName("type");
      for (const decl of varDecl.namedChildren) {
        if (decl.type !== "variable_declarator") continue;
        const name = decl.childForFieldName("name")?.text;
        if (name !== undefined) recordFieldType(fields, name, t);
      }
    } else if (member.type === "property_declaration") {
      const name = member.childForFieldName("name")?.text;
      const t = member.childForFieldName("type");
      if (name !== undefined) recordFieldType(fields, name, t);
    }
  }
  return fields;
}

/** Collects namespaces, using directives, and definition metadata in a linear walk. */
export function collectCSharpFacts(root: SyntaxNode): CSharpFileFacts {
  const namespaces: string[] = [];
  const nsSeen = new Set<string>();
  const usings: CsUsingFact[] = [];
  const defs: CSharpDefFacts[] = [];

  const addNs = (ns: string): void => {
    if (ns !== "" && !nsSeen.has(ns)) {
      nsSeen.add(ns);
      namespaces.push(ns);
    }
  };

  let fileScopeNs = "";

  const visitType = (node: SyntaxNode, ns: string, container: TypeKind | undefined): void => {
    const typeKind = TYPE_KINDS[node.type];
    const name = node.childForFieldName("name")?.text;
    if (typeKind === undefined || name === undefined) return;
    defs.push({
      name,
      startLine: node.startPosition.row + 1,
      startIndex: node.startIndex,
      endIndex: node.endIndex,
      nodeType: node.type,
      typeKind,
      namespace: ns,
      modifiers: modifiersOf(node),
      annotations: attributesOf(node),
      container,
      isConstructor: false,
      paramCount: undefined,
      paramTypes: [],
      returns: undefined,
      fields: collectTypeFields(node),
      typeName: name,
    });
    const body = node.childForFieldName("body");
    if (body === null) return;
    for (const member of expandPreprocNodes(body)) {
      if (TYPE_KINDS[member.type] !== undefined) {
        visitType(member, ns, typeKind);
      } else if (MEMBER_NODE_TYPES.has(member.type)) {
        const mName = member.childForFieldName("name")?.text;
        if (mName === undefined) continue;
        const isCtor = member.type === "constructor_declaration";
        const pFacts = parameterFacts(member.childForFieldName("parameters"));
        defs.push({
          name: mName,
          startLine: member.startPosition.row + 1,
          startIndex: member.startIndex,
          endIndex: member.endIndex,
          nodeType: member.type,
          typeKind: undefined,
          namespace: ns,
          modifiers: modifiersOf(member),
          annotations: attributesOf(member),
          container: typeKind,
          isConstructor: isCtor,
          paramCount: pFacts.count,
          paramTypes: pFacts.types,
          returns: isCtor ? undefined : typeKey(member.childForFieldName("returns")),
          fields: {},
          typeName: name,
        });
      }
    }
  };

  const visitNamespaceBody = (body: SyntaxNode, currentNs: string): void => {
    for (const child of expandPreprocNodes(body)) {
      if (child.type === "using_directive") {
        const u = parseUsing(child, currentNs);
        if (u !== undefined) usings.push(u);
      } else if (child.type === "namespace_declaration") {
        const sub = joinNamespace(currentNs, namespaceName(child));
        addNs(sub);
        const innerBody = child.childForFieldName("body");
        if (innerBody !== null) visitNamespaceBody(innerBody, sub);
      } else if (TYPE_KINDS[child.type] !== undefined) {
        visitType(child, currentNs, undefined);
      }
    }
  };

  for (const child of expandPreprocNodes(root)) {
    if (child.type === "file_scoped_namespace_declaration") {
      fileScopeNs = namespaceName(child);
      addNs(fileScopeNs);
    } else if (child.type === "using_directive") {
      const u = parseUsing(child, undefined);
      if (u !== undefined) usings.push(u);
    } else if (child.type === "namespace_declaration") {
      const ns = joinNamespace(fileScopeNs, namespaceName(child));
      addNs(ns);
      const body = child.childForFieldName("body");
      if (body !== null) visitNamespaceBody(body, ns);
    } else if (TYPE_KINDS[child.type] !== undefined) {
      visitType(child, fileScopeNs, undefined);
    }
  }

  return { namespaces, usings, defs };
}
