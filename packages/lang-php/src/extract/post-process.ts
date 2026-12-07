import type {
  Definition,
  FileExtraction,
  NodeMeta,
  RawImport,
  RawReference,
} from "@repoatlas/schema";
import { findEnclosingRanges, type SyntaxNode, type SyntaxTree } from "@repoatlas/treesitter";
import { collectPhpFacts, type PhpDefFacts } from "./tree-facts.ts";

function isPhpTestPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  const segs = lower.split("/");
  if (segs.some((s) => s === "tests" || s === "test")) return true;
  const base = segs[segs.length - 1] ?? "";
  return base.endsWith("test.php") || base.endsWith("tests.php");
}

function buildNormalizedImports(facts: ReturnType<typeof collectPhpFacts>): RawImport[] {
  return facts.uses.map((u) => {
    const imp: RawImport = {
      line: u.line,
      specifier: u.target,
      kind: "module",
    };
    if (u.alias !== undefined) imp.alias = u.alias;
    return imp;
  });
}

const QUALIFIED_REF_PARENTS = new Set([
  "function_call_expression",
  "object_creation_expression",
  "base_clause",
  "class_interface_clause",
]);

function collectQualifiedRefs(root: SyntaxNode): {
  absFlags: Map<string, boolean[]>;
  qualifiedFnCalls: Set<string>;
} {
  const absFlags = new Map<string, boolean[]>();
  const qualifiedFnCalls = new Set<string>();
  const stack: SyntaxNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) continue;
    if (
      node.type === "qualified_name" &&
      node.parent !== null &&
      QUALIFIED_REF_PARENTS.has(node.parent.type)
    ) {
      const hasNs = node.namedChildren.some((c) => c.type === "namespace_name");
      const nameNode = node.namedChildren.find((c) => c.type === "name");
      if (hasNs && nameNode !== undefined) {
        const key = `${nameNode.startPosition.row + 1}:${nameNode.text}`;
        const list = absFlags.get(key) ?? [];
        list.push(node.text.trimStart().startsWith("\\"));
        absFlags.set(key, list);
      }
      if (node.parent.type === "function_call_expression" && nameNode !== undefined) {
        const clean = node.text.replace(/\s+/g, "");
        const idx = clean.lastIndexOf("\\");
        const recv = idx === 0 ? "\\" : idx > 0 ? clean.slice(0, idx) : "";
        qualifiedFnCalls.add(`${nameNode.startPosition.row + 1}:${recv}:${nameNode.text}`);
      }
    }
    for (let i = node.namedChildren.length - 1; i >= 0; i--) {
      const child = node.namedChildren[i];
      if (child !== undefined) stack.push(child);
    }
  }
  return { absFlags, qualifiedFnCalls };
}

export function postProcessPhp(ex: FileExtraction, tree: SyntaxTree, _src: string): FileExtraction {
  const facts = collectPhpFacts(tree.rootNode);
  const { absFlags, qualifiedFnCalls } = collectQualifiedRefs(tree.rootNode);
  const references = ex.references.map((ref) => {
    if (
      ref.receiver === undefined ||
      ref.receiver.startsWith("$") ||
      ref.receiver.startsWith("\\")
    ) {
      return ref;
    }
    const isQualifiedKind =
      ref.kind === "instantiate" ||
      ref.kind === "extends" ||
      ref.kind === "implements" ||
      (ref.kind === "call" && !ref.receiver.includes("->"));
    if (!isQualifiedKind) return ref;
    const isAbs = absFlags.get(`${ref.line}:${ref.name}`)?.shift();
    if (isAbs === true) {
      return { ...ref, receiver: `\\${ref.receiver}` };
    }
    return ref;
  });
  const fileIsTest = isPhpTestPath(ex.file);

  const byKey = new Map<string, PhpDefFacts[]>();
  for (const f of facts.defs) {
    const key = `${f.startLine}:${f.name}`;
    const list = byKey.get(key);
    if (list === undefined) byKey.set(key, [f]);
    else list.push(f);
  }

  const owners: { localId: string; startIndex: number; endIndex: number }[] = [];
  const definitions: Definition[] = ex.definitions.map((def) => {
    const fact = byKey.get(`${def.span.startLine}:${def.name}`)?.shift();
    if (fact !== undefined) {
      owners.push({ localId: def.localId, startIndex: fact.startIndex, endIndex: fact.endIndex });
    }
    const meta: NodeMeta = {
      ...def.meta,
      loc: def.span.endLine - def.span.startLine + 1,
    };
    if (fact !== undefined) {
      meta.visibility = fact.visibility;
      meta.isExported = fact.visibility === "public";
      if (fact.isStatic) meta.isStatic = true;
      if (fact.isConstructor) meta.isConstructor = true;
      if (fact.namespace !== "") meta["php.namespace"] = fact.namespace;
      if (fact.phpKind !== undefined) meta["php.kind"] = fact.phpKind;
      if (fact.returns !== undefined) meta["php.returns"] = fact.returns;
      if (Object.keys(fact.fields).length > 0) meta["php.fields"] = fact.fields;
    }
    if (fileIsTest || def.name.endsWith("Test")) meta.isTest = true;
    return { ...def, meta };
  });

  const traitOwnerIdx = findEnclosingRanges(
    owners,
    facts.traitUses.map((t) => t.startIndex),
  );
  const traitRefs: RawReference[] = facts.traitUses.map((t, i) => {
    const fromLocalId = owners[traitOwnerIdx[i] ?? -1]?.localId;
    const ref: RawReference = { line: t.line, kind: "extends", name: t.name };
    if (t.receiver !== undefined) {
      ref.receiver = t.receiver;
      ref.receiverKind = t.receiver.replace(/^\\+/, "").includes("\\")
        ? "member-chain"
        : "identifier";
    }
    if (fromLocalId !== undefined) ref.fromLocalId = fromLocalId;
    return ref;
  });

  const typeOwnerIdx = findEnclosingRanges(
    owners,
    facts.typeRefs.map((d) => d.startIndex),
  );
  const typeRefs: RawReference[] = [];
  const seenTypes = new Set<string>();
  facts.typeRefs.forEach((draft, i) => {
    const fromLocalId = owners[typeOwnerIdx[i] ?? -1]?.localId;
    const key = `${fromLocalId ?? ""}|${draft.line}|${draft.receiver ?? ""}|${draft.name}`;
    if (seenTypes.has(key)) return;
    seenTypes.add(key);
    const ref: RawReference = { line: draft.line, kind: "type", name: draft.name };
    if (draft.receiver !== undefined) {
      ref.receiver = draft.receiver;
      ref.receiverKind = draft.receiver.replace(/^\\+/, "").includes("\\")
        ? "member-chain"
        : "identifier";
    }
    if (fromLocalId !== undefined) ref.fromLocalId = fromLocalId;
    typeRefs.push(ref);
  });

  const localOwnerIdx = findEnclosingRanges(
    owners,
    facts.localTypes.map((l) => l.startIndex),
  );
  const localTypes: Record<string, Record<string, string>> = {};
  facts.localTypes.forEach((l, i) => {
    const key = owners[localOwnerIdx[i] ?? -1]?.localId ?? "";
    const bucket = localTypes[key] ?? {};
    bucket[l.name] = l.type;
    localTypes[key] = bucket;
  });

  const meta: Record<string, unknown> = { ...ex.meta };
  if (facts.namespaces.length > 0) meta["php.namespaces"] = facts.namespaces;
  if (facts.uses.length > 0) meta["php.uses"] = facts.uses;
  if (Object.keys(localTypes).length > 0) meta["php.localTypes"] = localTypes;
  if (qualifiedFnCalls.size > 0) meta["php.qualifiedFnCalls"] = [...qualifiedFnCalls];
  if (fileIsTest || definitions.some((d) => d.meta?.isTest === true)) meta.isTest = true;

  return {
    ...ex,
    definitions,
    imports: buildNormalizedImports(facts),
    references: [...references, ...traitRefs, ...typeRefs],
    meta,
  };
}
