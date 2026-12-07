import type {
  Definition,
  FileExtraction,
  NodeMeta,
  RawImport,
  RawReference,
} from "@repoatlas/schema";
import { disambiguateLocalIds } from "@repoatlas/schema";
import { findEnclosingRanges, type SyntaxNode, type SyntaxTree } from "@repoatlas/treesitter";
import { collectRustFacts, type RustDefFacts } from "./tree-facts.ts";

function isRustTestPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  const segs = lower.split("/");
  if (segs.some((s) => s === "tests" || s === "test" || s === "benches")) return true;
  const base = segs[segs.length - 1] ?? "";
  return base.endsWith("_test.rs") || base === "tests.rs";
}

function buildNormalizedImports(facts: ReturnType<typeof collectRustFacts>): RawImport[] {
  const imports: RawImport[] = [];
  for (const modDecl of facts.mods) {
    if (!modDecl.isInline) {
      imports.push({
        line: modDecl.line,
        specifier: `mod::${modDecl.name}`,
        kind: "module",
      });
    }
  }
  for (const u of facts.uses) {
    const specifier = u.path.join("::");
    if (u.isWildcard) {
      imports.push({ line: u.line, specifier, kind: "wildcard" });
    } else if (u.alias !== undefined) {
      imports.push({ line: u.line, specifier, kind: "module", alias: u.alias });
    } else {
      imports.push({ line: u.line, specifier, kind: "module" });
    }
  }
  return imports;
}

function collectSelfScopedCallLines(root: SyntaxNode): Set<string> {
  const out = new Set<string>();
  const stack: SyntaxNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) continue;
    if (node.type === "call_expression") {
      let fn = node.childForFieldName("function");
      if (fn?.type === "generic_function") fn = fn.childForFieldName("function");
      if (fn?.type === "scoped_identifier") {
        const pathNode = fn.childForFieldName("path");
        const nameNode = fn.childForFieldName("name");
        if (pathNode?.text === "self" && nameNode !== null) {
          out.add(`${nameNode.startPosition.row + 1}:${nameNode.text}`);
        }
      }
    }
    for (let i = node.namedChildren.length - 1; i >= 0; i--) {
      const child = node.namedChildren[i];
      if (child !== undefined) stack.push(child);
    }
  }
  return out;
}

/**
 * Post-processes tree-sitter Rust output:
 * - attaches `impl` methods to `<modPrefix><Type>.<method>` (rewiring `fromLocalId` on refs)
 * - records `rust.mods`, `rust.uses`, `rust.impls`, `rust.localTypes` in file meta
 * - emits `type` references and `isTest` markers
 */
export function postProcessRust(
  ex: FileExtraction,
  tree: SyntaxTree,
  _src: string,
): FileExtraction {
  const facts = collectRustFacts(tree.rootNode);
  const fileIsTest = isRustTestPath(ex.file);

  const byKey = new Map<string, RustDefFacts[]>();
  for (const f of facts.defs) {
    const key = `${f.startLine}:${f.name}`;
    const list = byKey.get(key);
    if (list === undefined) byKey.set(key, [f]);
    else list.push(f);
  }

  // First pass: assign desired localIds and track same-file types for parentLocalId attachment.
  const matchedList: Array<{ def: Definition; fact: RustDefFacts | undefined }> = [];
  const sameFileTypes = new Map<string, string>(); // "modPrefix|typeName" -> localId

  for (const def of ex.definitions) {
    const fact = byKey.get(`${def.span.startLine}:${def.name}`)?.shift();
    matchedList.push({ def, fact });
    if (fact !== undefined && fact.rustKind !== undefined && fact.rustKind !== "trait") {
      const modPrefix = fact.modPath.length > 0 ? `${fact.modPath.join(".")}.` : "";
      sameFileTypes.set(`${modPrefix}|${fact.name}`, `${modPrefix}${fact.name}`);
    }
  }

  const rawRecords = matchedList.map(({ def, fact }) => {
    const modPrefix =
      fact !== undefined && fact.modPath.length > 0 ? `${fact.modPath.join(".")}.` : "";
    let desiredLocalId = def.localId;
    let parentLocalId = def.parentLocalId;

    if (fact !== undefined) {
      if (fact.implKey !== undefined && fact.implTypeName !== undefined) {
        desiredLocalId = `${modPrefix}${fact.implTypeName}.${def.name}`;
        const sameFileParent = sameFileTypes.get(`${modPrefix}|${fact.implTypeName}`);
        parentLocalId = sameFileParent;
      } else if (def.kind === "method" && fact.implTypeName !== undefined) {
        // Trait method
        desiredLocalId = `${modPrefix}${fact.implTypeName}.${def.name}`;
        parentLocalId = `${modPrefix}${fact.implTypeName}`;
      } else {
        desiredLocalId = `${modPrefix}${def.name}`;
        parentLocalId = undefined;
      }
    }

    return {
      def,
      fact,
      desiredLocalId,
      parentLocalId,
      startLine: def.span.startLine,
    };
  });

  const finalIds = disambiguateLocalIds(
    rawRecords.map((r) => ({ localId: r.desiredLocalId, startLine: r.startLine })),
  );

  const idRemap = new Map<string, string>();
  const owners: { localId: string; startIndex: number; endIndex: number }[] = [];
  const definitions: Definition[] = rawRecords.map((rec, i) => {
    const finalId = finalIds[i] as string;
    idRemap.set(rec.def.localId, finalId);
    const fact = rec.fact;
    if (fact !== undefined) {
      owners.push({ localId: finalId, startIndex: fact.startIndex, endIndex: fact.endIndex });
    }
    const meta: NodeMeta = {
      ...rec.def.meta,
      loc: rec.def.span.endLine - rec.def.span.startLine + 1,
    };
    if (fact !== undefined) {
      meta.visibility = fact.visibility;
      meta.isExported = fact.visibility === "public";
      if (fact.isStatic) meta.isStatic = true;
      if (fact.isAsync) meta.isAsync = true;
      if (fact.rustKind !== undefined) meta["rust.kind"] = fact.rustKind;
      if (fact.returns !== undefined) meta["rust.returns"] = fact.returns;
      if (Object.keys(fact.fields).length > 0) meta["rust.fields"] = fact.fields;
      if (fact.implKey !== undefined) meta["rust.implKey"] = fact.implKey;
      if (fact.implTypeName !== undefined) meta["rust.implType"] = fact.implTypeName;
      if (fact.modPath.length > 0) meta["rust.modPath"] = fact.modPath;
      if (fileIsTest || fact.isTest) meta.isTest = true;
    } else if (fileIsTest) {
      meta.isTest = true;
    }

    const updated: Definition = {
      localId: finalId,
      kind: rec.def.kind,
      name: rec.def.name,
      span: rec.def.span,
      meta,
    };
    if (rec.parentLocalId !== undefined) updated.parentLocalId = rec.parentLocalId;
    if (rec.def.signature !== undefined) updated.signature = rec.def.signature;
    return updated;
  });

  const selfScopedCalls = collectSelfScopedCallLines(tree.rootNode);
  // Update fromLocalId on engine references after impl/mod localId rewrites,
  // and distinguish `self::fn()` scoped module calls from `self.m()` method calls.
  const remappedRefs: RawReference[] = ex.references.map((ref) => {
    const mapped = ref.fromLocalId === undefined ? undefined : idRemap.get(ref.fromLocalId);
    const nextFrom = mapped === undefined ? ref.fromLocalId : mapped;
    const isSelfScoped =
      ref.kind === "call" &&
      ref.receiver === "self" &&
      selfScopedCalls.has(`${ref.line}:${ref.name}`);
    if (nextFrom === ref.fromLocalId && !isSelfScoped) return ref;
    return {
      ...ref,
      ...(nextFrom !== undefined ? { fromLocalId: nextFrom } : {}),
      ...(isSelfScoped ? { receiverKind: "identifier" as const } : {}),
    };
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
      ref.receiverKind = draft.receiver.includes("::") ? "member-chain" : "identifier";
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
  if (facts.mods.length > 0) meta["rust.mods"] = facts.mods;
  if (facts.uses.length > 0) meta["rust.uses"] = facts.uses;
  if (facts.impls.length > 0) meta["rust.impls"] = facts.impls;
  if (Object.keys(localTypes).length > 0) meta["rust.localTypes"] = localTypes;
  if (fileIsTest || definitions.some((d) => d.meta?.isTest === true)) meta.isTest = true;

  return {
    ...ex,
    definitions,
    imports: buildNormalizedImports(facts),
    references: [...remappedRefs, ...typeRefs],
    meta,
  };
}
