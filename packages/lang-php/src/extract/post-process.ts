import type {
  Definition,
  FileExtraction,
  NodeMeta,
  RawImport,
  RawReference,
} from "@repoatlas/schema";
import { findEnclosingRanges, type SyntaxTree } from "@repoatlas/treesitter";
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

export function postProcessPhp(ex: FileExtraction, tree: SyntaxTree, _src: string): FileExtraction {
  const facts = collectPhpFacts(tree.rootNode);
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
      ref.receiverKind = t.receiver.includes("\\") ? "member-chain" : "identifier";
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
      ref.receiverKind = draft.receiver.includes("\\") ? "member-chain" : "identifier";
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
  if (fileIsTest || definitions.some((d) => d.meta?.isTest === true)) meta.isTest = true;

  return {
    ...ex,
    definitions,
    imports: buildNormalizedImports(facts),
    references: [...ex.references, ...traitRefs, ...typeRefs],
    meta,
  };
}
