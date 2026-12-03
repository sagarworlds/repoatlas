import type {
  Definition,
  FileExtraction,
  NodeMeta,
  RawImport,
  RawReference,
} from "@repoatlas/schema";
import { findEnclosingRanges, type SyntaxTree } from "@repoatlas/treesitter";
import { collectRubyFacts, RUBY_BARE_IGNORED, type RubyDefFacts } from "./tree-facts.ts";

function isRubyTestPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  const segs = lower.split("/");
  if (segs.some((s) => s === "test" || s === "tests" || s === "spec")) return true;
  const base = segs[segs.length - 1] ?? "";
  return base.endsWith("_test.rb") || base.endsWith("_spec.rb");
}

function buildNormalizedImports(facts: ReturnType<typeof collectRubyFacts>): RawImport[] {
  return facts.requires.map((r) => ({
    line: r.line,
    specifier: r.specifier,
    kind: "module",
    isRelative: r.kind === "require_relative" || r.specifier.startsWith("."),
  }));
}

export function postProcessRuby(
  ex: FileExtraction,
  tree: SyntaxTree,
  _src: string,
): FileExtraction {
  const facts = collectRubyFacts(tree.rootNode);
  const fileIsTest = isRubyTestPath(ex.file);

  const byKey = new Map<string, RubyDefFacts[]>();
  for (const f of facts.defs) {
    const key = `${f.startLine}:${f.name}`;
    const list = byKey.get(key);
    if (list === undefined) byKey.set(key, [f]);
    else list.push(f);
  }

  const owners: { localId: string; startIndex: number; endIndex: number; name: string }[] = [];
  const definitions: Definition[] = ex.definitions.map((def) => {
    const fact = byKey.get(`${def.span.startLine}:${def.name}`)?.shift();
    if (fact !== undefined) {
      owners.push({
        localId: def.localId,
        startIndex: fact.startIndex,
        endIndex: fact.endIndex,
        name: fact.name,
      });
    }
    const kind = def.kind === "method" && def.parentLocalId === undefined ? "function" : def.kind;
    const meta: NodeMeta = {
      ...def.meta,
      loc: def.span.endLine - def.span.startLine + 1,
    };
    if (fact !== undefined) {
      if (fact.constPath.length > 0) meta["rb.constPath"] = fact.constPath.join("::");
      if (fact.isModule) meta["rb.kind"] = "module";
      if (fact.isSingletonMethod) meta.isStatic = true;
      if (fact.isConstructor) meta.isConstructor = true;
    }
    if (fileIsTest) meta.isTest = true;
    return { ...def, kind, meta };
  });

  // Drop require/require_relative/include/extend/prepend/builtins from references.scm call captures
  const filteredRefs = ex.references.filter((ref) => {
    if (ref.kind === "call" && ref.receiver === undefined && RUBY_BARE_IGNORED.has(ref.name)) {
      return false;
    }
    return true;
  });

  // Mixins (`include` / `extend` / `prepend`): emit as `implements` internally so resolve emits `extends` + `meta.mixin = true`
  const mixinOwnerIdx = findEnclosingRanges(
    owners,
    facts.mixins.map((m) => m.startIndex),
  );
  const mixinRefs: RawReference[] = [];
  facts.mixins.forEach((m, i) => {
    const fromLocalId = owners[mixinOwnerIdx[i] ?? -1]?.localId;
    if (fromLocalId === undefined) return;
    const ref: RawReference = {
      line: m.line,
      kind: "implements",
      fromLocalId,
      name: m.name,
    };
    if (m.receiver !== undefined) {
      ref.receiver = m.receiver;
      ref.receiverKind = m.receiver.includes("::") ? "member-chain" : "identifier";
    }
    mixinRefs.push(ref);
  });

  // `super` / `super(args)` calls
  const superOwnerIdx = findEnclosingRanges(
    owners,
    facts.supers.map((s) => s.startIndex),
  );
  const superRefs: RawReference[] = [];
  facts.supers.forEach((s, i) => {
    const owner = owners[superOwnerIdx[i] ?? -1];
    if (owner === undefined) return;
    superRefs.push({
      line: s.line,
      kind: "call",
      fromLocalId: owner.localId,
      name: owner.name,
      receiver: "super",
      receiverKind: "super",
      argCount: s.argCount,
    });
  });

  // Bare identifier calls (only when not preceded by a local assignment or parameter)
  const bareOwnerIdx = findEnclosingRanges(
    owners,
    facts.bareCalls.map((b) => b.startIndex),
  );
  const bareRefs: RawReference[] = facts.bareCalls.map((b, i) => {
    const fromLocalId = owners[bareOwnerIdx[i] ?? -1]?.localId;
    const ref: RawReference = { line: b.line, kind: "call", name: b.name };
    if (fromLocalId !== undefined) ref.fromLocalId = fromLocalId;
    return ref;
  });

  const meta: Record<string, unknown> = { ...ex.meta };
  if (facts.requires.length > 0) meta["rb.requires"] = facts.requires;
  if (fileIsTest) meta.isTest = true;

  return {
    ...ex,
    definitions,
    imports: buildNormalizedImports(facts),
    references: [...filteredRefs, ...mixinRefs, ...superRefs, ...bareRefs],
    meta,
  };
}
