import type { Confidence, EdgeMeta, GraphEdge, GraphNode } from "@repoatlas/schema";
import { externalId, fileId } from "@repoatlas/schema";
import { compareText } from "./csharp-names.ts";
import type { FileScope } from "./scope.ts";

interface Accumulator {
  src: string;
  dst: string;
  line: number;
  confidence: Confidence;
  aliases: Set<string>;
  packages: Set<string>;
}

function addEdge(
  byKey: Map<string, Accumulator>,
  src: string,
  dst: string,
  line: number,
  confidence: Confidence,
  alias: string | undefined,
  packageName: string | undefined,
): void {
  if (src === dst) return;
  const key = `${src}\u0000${dst}`;
  let acc = byKey.get(key);
  if (acc === undefined) {
    acc = { src, dst, line, confidence, aliases: new Set(), packages: new Set() };
    byKey.set(key, acc);
  } else {
    if (confidence === "exact") acc.confidence = "exact";
    acc.line = Math.min(acc.line, line);
  }
  if (alias !== undefined && alias !== "") acc.aliases.add(alias);
  if (packageName !== undefined && packageName !== "") acc.packages.add(packageName);
}

function toEdge(acc: Accumulator): GraphEdge {
  const meta: EdgeMeta = {};
  if (acc.aliases.size > 0) meta.alias = [...acc.aliases].sort(compareText)[0];
  if (acc.packages.size > 0) {
    const packages = [...acc.packages].sort(compareText);
    meta.package = packages[0];
    meta.packages = packages;
  }
  const edge: GraphEdge = {
    src: acc.src,
    dst: acc.dst,
    kind: "imports",
    confidence: acc.confidence,
    line: acc.line,
  };
  if (Object.keys(meta).length > 0) edge.meta = meta;
  return edge;
}

export function buildImportEdges(scopes: readonly FileScope[]): {
  imports: GraphEdge[];
  externals: GraphNode[];
} {
  const byKey = new Map<string, Accumulator>();
  for (const scope of scopes) {
    const src = fileId(scope.file);
    for (const outcome of scope.outcomes) {
      const target = outcome.target;
      if (target.kind === "file") {
        addEdge(byKey, src, fileId(target.file), outcome.line, "exact", outcome.alias, undefined);
      } else if (target.kind === "external") {
        addEdge(
          byKey,
          src,
          externalId("nuget", target.key),
          outcome.line,
          "inferred",
          outcome.alias,
          target.namespaceName,
        );
      }
    }
    for (const [file, line] of scope.wildcardUses) {
      addEdge(byKey, src, fileId(file), line, "inferred", undefined, undefined);
    }
  }
  const imports = [...byKey.values()]
    .map(toEdge)
    .sort((a, b) => compareText(a.src, b.src) || compareText(a.dst, b.dst));
  const externalIds = [
    ...new Set(imports.filter((e) => e.dst.startsWith("ext:")).map((e) => e.dst)),
  ];
  const externals: GraphNode[] = externalIds.sort(compareText).map((id) => ({
    id,
    kind: "external",
    name: id.slice("ext:nuget:".length),
    meta: { ecosystem: "nuget" },
  }));
  return { imports, externals };
}
