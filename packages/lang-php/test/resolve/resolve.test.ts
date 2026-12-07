import type { RepoView, SymbolIndex } from "@repoatlas/plugin-api";
import type { FileExtraction, GraphNode } from "@repoatlas/schema";
import { fileId, symbolId } from "@repoatlas/schema";
import { describe, expect, it } from "vitest";
import { extractPhp } from "../../src/extract/index.ts";
import { phpPrepare } from "../../src/prepare/index.ts";
import { resolvePhpDetailed } from "../../src/resolve/index.ts";

function buildRepoView(files: Record<string, string>): RepoView {
  return {
    exists: (p) => Object.hasOwn(files, p),
    isDir: () => false,
    read: async (p) => files[p],
    readSync: (p) => files[p],
    list: () => [],
  };
}

function buildIndex(extractions: FileExtraction[]): SymbolIndex {
  const byId = new Map<string, GraphNode>();
  const byFile = new Map<string, GraphNode[]>();
  const byShortName = new Map<string, GraphNode[]>();
  const members = new Map<string, GraphNode[]>();
  for (const ex of extractions) {
    byFile.set(ex.file, []);
    for (const def of ex.definitions) {
      const parentId =
        def.parentLocalId === undefined ? fileId(ex.file) : symbolId(ex.file, def.parentLocalId);
      const node: GraphNode = {
        id: symbolId(ex.file, def.localId),
        kind: def.kind,
        name: def.name,
        file: ex.file,
        parentId,
        language: "php",
        span: def.span,
        meta: def.meta,
      };
      byId.set(node.id, node);
      byFile.get(ex.file)?.push(node);
      const list = byShortName.get(def.name) ?? [];
      list.push(node);
      byShortName.set(def.name, list);
      if (def.parentLocalId !== undefined) {
        const m = members.get(parentId) ?? [];
        m.push(node);
        members.set(parentId, m);
      }
    }
  }
  return {
    byId,
    byFile,
    byQualifiedName: new Map(),
    byShortName,
    moduleToFiles: new Map(),
    membersOf: (id) => members.get(id) ?? [],
    superTypesOf: () => [],
  };
}

describe("resolvePhpDetailed", () => {
  it("resolves use function/const imports and root-qualified global references", async () => {
    const files: Record<string, string> = {
      "composer.json": JSON.stringify({ autoload: { "psr-4": { "App\\": "src/" } } }),
      "src/globals.php": `<?php
class BaseEntity {}
interface Markable {}
trait Loggable {}
function root_helper(): void {}
`,
      "src/helpers.php": `<?php
namespace App\\Util;
const MAX_ITEMS = 10;
function format_name(): void {}
function grouped_fn(): void {}
`,
      "src/Shadow.php": `<?php
namespace Demo\\App\\Util;
function format_name(): void {}
`,
      "src/Runner.php": `<?php
namespace Demo;

use function App\\Util\\format_name;
use const App\\Util\\MAX_ITEMS;
use App\\Util\\{function grouped_fn, const MAX_ITEMS as MAX2};

class Runner extends \\BaseEntity implements \\Markable {
  use \\Loggable;

  public function go(): void {
    format_name();
    grouped_fn();
    \\root_helper();
    \\App\\Util\\format_name();
    \\strlen("x");
    $b = new \\BaseEntity();
  }
}
`,
    };
    const extractions = await Promise.all(
      Object.entries(files)
        .filter(([p]) => p.endsWith(".php"))
        .map(([p, content]) => extractPhp({ path: p, content })),
    );
    const repo = buildRepoView(files);
    const info = await phpPrepare({
      files: [],
      allFiles: Object.entries(files).map(([p, c]) => ({ path: p, bytes: c.length })),
      repo,
    });
    const { result } = await resolvePhpDetailed({
      extractions,
      index: buildIndex(extractions),
      info,
      repo,
    });

    const runnerCls = "sym:src/Runner.php#Runner";
    const goFn = "sym:src/Runner.php#Runner.go";
    expect(
      result.edges.some(
        (e) =>
          e.src === runnerCls && e.dst === "sym:src/globals.php#BaseEntity" && e.kind === "extends",
      ),
    ).toBe(true);
    expect(
      result.edges.some(
        (e) =>
          e.src === runnerCls &&
          e.dst === "sym:src/globals.php#Markable" &&
          e.kind === "implements",
      ),
    ).toBe(true);
    expect(
      result.edges.some(
        (e) =>
          e.src === runnerCls && e.dst === "sym:src/globals.php#Loggable" && e.kind === "extends",
      ),
    ).toBe(true);
    expect(
      result.edges.some(
        (e) => e.src === goFn && e.dst === "sym:src/helpers.php#format_name" && e.kind === "calls",
      ),
    ).toBe(true);
    expect(
      result.edges.some(
        (e) => e.src === goFn && e.dst === "sym:src/helpers.php#grouped_fn" && e.kind === "calls",
      ),
    ).toBe(true);
    expect(
      result.edges.some(
        (e) => e.src === goFn && e.dst === "sym:src/globals.php#root_helper" && e.kind === "calls",
      ),
    ).toBe(true);
    expect(
      result.edges.some((e) => e.src === goFn && e.dst === "sym:src/Shadow.php#format_name"),
    ).toBe(false);
    expect(result.externals.some((n) => n.name.includes("MAX_ITEMS"))).toBe(false);
    expect(result.unresolved).toEqual([]);
  });

  it("handles qualified function calls cleanly and checks namespace/use before builtins", async () => {
    const files: Record<string, string> = {
      "composer.json": JSON.stringify({ autoload: { "psr-4": { "App\\": "src/" } } }),
      "src/Sub.php": `<?php
namespace App\\Sub;
function sub_helper(): void {}
`,
      "src/Other.php": `<?php
namespace Other;
function sort(): void {}
function unique_fn(): void {}
`,
      "src/Caller.php": `<?php
namespace App;

use function Other\\sort;

function run(): void {
  sort();
  Sub\\sub_helper();
  \\Missing\\Ns\\unique_fn();
}
`,
    };
    const extractions = await Promise.all(
      Object.entries(files)
        .filter(([p]) => p.endsWith(".php"))
        .map(([p, content]) => extractPhp({ path: p, content })),
    );
    const repo = buildRepoView(files);
    const info = await phpPrepare({
      files: [],
      allFiles: Object.entries(files).map(([p, c]) => ({ path: p, bytes: c.length })),
      repo,
    });
    const { result } = await resolvePhpDetailed({
      extractions,
      index: buildIndex(extractions),
      info,
      repo,
    });
    const runCalls = result.edges.filter(
      (e) => e.src === "sym:src/Caller.php#run" && e.kind === "calls",
    );
    expect(runCalls.some((e) => e.dst === "sym:src/Other.php#sort")).toBe(true);
    expect(runCalls.some((e) => e.dst === "sym:src/Sub.php#sub_helper")).toBe(true);
    expect(runCalls.some((e) => e.dst === "sym:src/Other.php#unique_fn")).toBe(false);
  });
});
