import type { Definition, FileExtraction, NodeMeta, RawReference } from "@repoatlas/schema";
import { findEnclosingRanges, type SyntaxNode, type SyntaxTree } from "@repoatlas/treesitter";
import { inferCSharpReceiverType } from "../spec/receiver-type.ts";
import { collectCSharpCallFacts } from "./call-facts.ts";
import { type CSharpDefFacts, collectCSharpFacts } from "./definition-facts.ts";
import { isCSharpTestAttribute, isCSharpTestClassName, isCSharpTestPath } from "./test-path.ts";
import { isVarType, typeHint } from "./type-names.ts";
import { collectTypeRefs } from "./type-refs.ts";

function visibilityOf(facts: CSharpDefFacts): NonNullable<NodeMeta["visibility"]> {
  if (facts.modifiers.includes("public")) return "public";
  if (facts.modifiers.includes("protected")) return "protected";
  if (facts.modifiers.includes("private")) return "private";
  if (facts.modifiers.includes("internal")) return "internal";
  if (facts.container === "interface") return "public";
  if (facts.typeKind !== undefined && facts.container === undefined) return "internal";
  return "private";
}

function definitionMeta(
  def: Definition,
  facts: CSharpDefFacts | undefined,
  fileIsTest: boolean,
  testTypes: Set<string>,
): NodeMeta {
  const meta: NodeMeta = { ...def.meta };
  meta.loc = def.span.endLine - def.span.startLine + 1;
  if (facts === undefined) {
    if (fileIsTest) meta.isTest = true;
    return meta;
  }
  const visibility = visibilityOf(facts);
  meta.visibility = visibility;
  meta.isExported = visibility === "public";
  if (facts.modifiers.includes("static")) meta.isStatic = true;
  if (facts.modifiers.includes("abstract")) meta["cs.abstract"] = true;
  if (facts.modifiers.includes("async")) meta.isAsync = true;
  if (facts.modifiers.includes("partial")) meta.partial = true;
  if (facts.namespace !== "") meta["cs.namespace"] = facts.namespace;
  if (facts.typeKind === "struct" || facts.typeKind === "record" || facts.typeKind === "enum") {
    meta["cs.kind"] = facts.typeKind;
  }
  if (facts.annotations.length > 0) meta["cs.annotations"] = facts.annotations;
  if (facts.isConstructor) meta.isConstructor = true;
  if (facts.paramCount !== undefined) {
    meta["cs.params"] = facts.paramCount;
    if (facts.paramTypes.length > 0) meta["cs.paramTypes"] = facts.paramTypes;
  }
  if (facts.returns !== undefined) meta["cs.returns"] = facts.returns;
  if (Object.keys(facts.fields).length > 0) meta["cs.fields"] = facts.fields;

  const testClass = facts.typeKind !== undefined && isCSharpTestClassName(facts.name);
  if (
    testClass ||
    (facts.typeKind !== undefined && facts.annotations.some(isCSharpTestAttribute))
  ) {
    testTypes.add(facts.name);
  }
  const inTestType = facts.typeName !== undefined && testTypes.has(facts.typeName);
  const testMethod = facts.typeKind === undefined && facts.annotations.some(isCSharpTestAttribute);
  if (fileIsTest || testClass || inTestType || testMethod) meta.isTest = true;
  return meta;
}

function collectLocalTypesByOwner(
  root: SyntaxNode,
  owners: readonly { localId: string; startIndex: number; endIndex: number }[],
): Record<string, Record<string, string>> {
  const drafts: Array<{ startIndex: number; name: string; type: string }> = [];
  const stack: SyntaxNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as SyntaxNode;
    if (node.type === "parameter") {
      const name = node.childForFieldName("name")?.text;
      const hint = typeHint(node.childForFieldName("type"));
      if (name !== undefined && hint !== undefined) {
        drafts.push({ startIndex: node.startIndex, name, type: hint });
      }
    } else if (node.type === "variable_declaration") {
      const typeNode = node.childForFieldName("type");
      let hint = isVarType(typeNode) ? undefined : typeHint(typeNode);
      for (const decl of node.namedChildren) {
        if (decl.type !== "variable_declarator") continue;
        const name = decl.childForFieldName("name")?.text;
        if (name === undefined) continue;
        if (hint === undefined && isVarType(typeNode)) {
          const nameId = decl.childForFieldName("name")?.id;
          const rawVal = decl.namedChildren.find(
            (c) => c.id !== nameId && c.type !== "bracketed_argument_list",
          );
          const val =
            rawVal?.type === "equals_value_clause"
              ? (rawVal.namedChildren[0] ?? null)
              : (rawVal ?? null);
          if (val?.type === "object_creation_expression" || val?.type === "cast_expression") {
            hint = typeHint(val.childForFieldName("type"));
          }
        }
        if (hint !== undefined) drafts.push({ startIndex: decl.startIndex, name, type: hint });
      }
    } else if (node.type === "declaration_pattern") {
      const name = node.childForFieldName("name")?.text;
      const hint = typeHint(node.childForFieldName("type"));
      if (name !== undefined && hint !== undefined) {
        drafts.push({ startIndex: node.startIndex, name, type: hint });
      }
    }
    for (let i = node.namedChildCount - 1; i >= 0; i--) {
      const c = node.namedChild(i);
      if (c !== null) stack.push(c);
    }
  }
  const ownerIndexes = findEnclosingRanges(
    owners,
    drafts.map((d) => d.startIndex),
  );
  const byOwner: Record<string, Record<string, string>> = {};
  drafts.forEach((d, i) => {
    const key = owners[ownerIndexes[i] ?? -1]?.localId ?? "";
    const bucket = byOwner[key] ?? {};
    bucket[d.name] = d.type;
    byOwner[key] = bucket;
  });
  return byOwner;
}

/**
 * C# post-processing on top of the generic tree-sitter engine:
 * - enriches definitions with namespace, partial flag, visibility, params, returns, fields, isTest
 * - emits `type` references, `?.` calls, `: this()`/`: base()`, and target-typed `new()`
 * - stores file meta (`cs.namespaces`, `cs.usings`, `cs.callArgs`, `cs.localTypes`, `isTest`)
 */
export function postProcessCSharp(
  ex: FileExtraction,
  tree: SyntaxTree,
  src: string,
): FileExtraction {
  const facts = collectCSharpFacts(tree.rootNode);
  const fileIsTest = isCSharpTestPath(ex.file);

  const byKey = new Map<string, CSharpDefFacts[]>();
  for (const f of facts.defs) {
    const key = `${f.startLine}:${f.name}`;
    const list = byKey.get(key);
    if (list === undefined) byKey.set(key, [f]);
    else list.push(f);
  }

  const owners: { localId: string; startIndex: number; endIndex: number }[] = [];
  const testTypes = new Set<string>();
  const definitions: Definition[] = [];
  for (const def of ex.definitions) {
    const matched = byKey.get(`${def.span.startLine}:${def.name}`)?.shift();
    if (matched !== undefined) {
      owners.push({
        localId: def.localId,
        startIndex: matched.startIndex,
        endIndex: matched.endIndex,
      });
    }
    definitions.push({ ...def, meta: definitionMeta(def, matched, fileIsTest, testTypes) });
  }

  const typeDrafts = collectTypeRefs(tree.rootNode);
  const typeOwnerIdx = findEnclosingRanges(
    owners,
    typeDrafts.map((d) => d.startIndex),
  );
  const typeRefs: RawReference[] = [];
  const seenTypeKeys = new Set<string>();
  typeDrafts.forEach((draft, i) => {
    const fromLocalId = owners[typeOwnerIdx[i] ?? -1]?.localId;
    const key = `${fromLocalId ?? ""}|${draft.line}|${draft.receiver ?? ""}|${draft.name}`;
    if (seenTypeKeys.has(key)) return;
    seenTypeKeys.add(key);
    const ref: RawReference = { line: draft.line, kind: "type", name: draft.name };
    if (draft.receiver !== undefined) {
      ref.receiver = draft.receiver;
      ref.receiverKind = draft.receiver.includes(".") ? "member-chain" : "identifier";
    }
    if (fromLocalId !== undefined) ref.fromLocalId = fromLocalId;
    typeRefs.push(ref);
  });

  const callFacts = collectCSharpCallFacts(tree.rootNode);
  const extraOwnerIdx = findEnclosingRanges(
    owners,
    callFacts.extraRefs.map((d) => d.startIndex),
  );
  const extraRefs: RawReference[] = callFacts.extraRefs.map((draft, i) => {
    const fromLocalId = owners[extraOwnerIdx[i] ?? -1]?.localId;
    const ref: RawReference = { ...draft.reference };
    if (fromLocalId !== undefined) ref.fromLocalId = fromLocalId;
    if (
      draft.receiverNode !== undefined &&
      ref.receiverKind !== "self" &&
      ref.receiverKind !== "super"
    ) {
      const hint = inferCSharpReceiverType({
        receiverNode: draft.receiverNode,
        referenceNode: draft.receiverNode,
        enclosingDefinitionNode: undefined,
        root: tree.rootNode,
        src,
      });
      if (hint !== undefined && hint !== "") ref.receiverTypeHint = hint;
    }
    return ref;
  });

  const localTypes = collectLocalTypesByOwner(tree.rootNode, owners);
  const meta: Record<string, unknown> = { ...ex.meta };
  if (facts.namespaces.length > 0) meta["cs.namespaces"] = facts.namespaces;
  if (facts.usings.length > 0) meta["cs.usings"] = facts.usings;
  if (Object.keys(callFacts.callArgs).length > 0) meta["cs.callArgs"] = callFacts.callArgs;
  if (Object.keys(localTypes).length > 0) meta["cs.localTypes"] = localTypes;
  if (fileIsTest || definitions.some((d) => d.meta?.isTest === true)) meta.isTest = true;

  return {
    ...ex,
    definitions,
    references: [...ex.references, ...extraRefs, ...typeRefs],
    meta,
  };
}
