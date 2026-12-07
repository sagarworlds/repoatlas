import type { RepoView, SymbolIndex } from "@repoatlas/plugin-api";
import type { FileExtraction, GraphNode } from "@repoatlas/schema";
import { fileId, symbolId } from "@repoatlas/schema";
import { describe, expect, it } from "vitest";
import { extractRust } from "../../src/extract/index.ts";
import { rustPrepare } from "../../src/prepare/index.ts";
import { resolveRustDetailed } from "../../src/resolve/index.ts";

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
        qualifiedName: def.localId,
        language: "rust",
        file: ex.file,
        span: def.span,
        parentId,
        meta: def.meta,
      };
      byId.set(node.id, node);
      byFile.get(ex.file)?.push(node);
      const list = byShortName.get(def.name) ?? [];
      list.push(node);
      byShortName.set(def.name, list);
      const mList = members.get(parentId) ?? [];
      mList.push(node);
      members.set(parentId, mList);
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

describe("resolveRustDetailed", () => {
  it("resolves cross-file impl blocks, super:: paths, and struct field method chains", async () => {
    const files: Record<string, string> = {
      "Cargo.toml": `[package]\nname = "demo"\nversion = "0.1.0"`,
      "src/lib.rs": `pub mod store;\npub mod app;`,
      "src/store.rs": `
pub struct Store;
impl Store {
  pub fn fetch(&self) {}
}
`,
      "src/app.rs": `
use super::store::Store;

pub struct App {
  store: Store,
}

impl App {
  pub fn run(&self) {
    self.store.fetch();
  }
}
`,
    };
    const extractions = await Promise.all(
      Object.entries(files)
        .filter(([p]) => p.endsWith(".rs"))
        .map(([p, content]) => extractRust({ path: p, content })),
    );
    const repo = buildRepoView(files);
    const info = await rustPrepare({
      files: [],
      allFiles: Object.entries(files).map(([p, c]) => ({ path: p, bytes: c.length })),
      repo,
    });
    const { result } = await resolveRustDetailed({
      extractions,
      index: buildIndex(extractions),
      info,
      repo,
    });

    expect(
      result.edges.some(
        (e) =>
          e.src === "sym:src/app.rs#App.run" &&
          e.dst === "sym:src/store.rs#Store.fetch" &&
          e.kind === "calls",
      ),
    ).toBe(true);
    expect(result.unresolved).toEqual([]);
  });

  it("isolates per-file implKey values across files and resolves same-module Type::method()", async () => {
    const files: Record<string, string> = {
      "Cargo.toml": `[package]\nname = "demo"\nversion = "0.1.0"`,
      "src/lib.rs": `pub mod a;\npub mod b;`,
      "src/a.rs": `
pub struct Alpha;
impl Alpha {
  pub fn new() -> Self { Alpha }
  pub fn ping(&self) {}
  pub fn run(&self) {
    let a = Alpha::new();
    a.ping();
    self.ping();
  }
}
`,
      "src/b.rs": `
pub struct Beta;
impl Beta {
  pub fn ping(&self) {}
}
`,
    };
    const extractions = await Promise.all(
      Object.entries(files)
        .filter(([p]) => p.endsWith(".rs"))
        .map(([p, content]) => extractRust({ path: p, content })),
    );
    const repo = buildRepoView(files);
    const info = await rustPrepare({
      files: [],
      allFiles: Object.entries(files).map(([p, c]) => ({ path: p, bytes: c.length })),
      repo,
    });
    const { result } = await resolveRustDetailed({
      extractions,
      index: buildIndex(extractions),
      info,
      repo,
    });

    const alphaCalls = result.edges.filter(
      (e) => e.src === "sym:src/a.rs#Alpha.run" && e.kind === "calls",
    );
    expect(
      alphaCalls.some((e) => e.dst === "sym:src/a.rs#Alpha.new" && e.confidence === "inferred"),
    ).toBe(true);
    expect(
      alphaCalls.some((e) => e.dst === "sym:src/a.rs#Alpha.ping" && e.confidence === "inferred"),
    ).toBe(true);
    expect(alphaCalls.some((e) => e.dst === "sym:src/b.rs#Beta.ping")).toBe(false);
  });

  it("resolves Self { ... } struct literals and self::fn() module calls", async () => {
    const files: Record<string, string> = {
      "Cargo.toml": `[package]\nname = "demo"\nversion = "0.1.0"`,
      "src/lib.rs": `
fn helper() {}

pub struct Item {
  val: i32,
}

impl Item {
  pub fn new(val: i32) -> Self {
    self::helper();
    Self { val }
  }
}
`,
    };
    const extractions = await Promise.all(
      Object.entries(files)
        .filter(([p]) => p.endsWith(".rs"))
        .map(([p, content]) => extractRust({ path: p, content })),
    );
    const repo = buildRepoView(files);
    const info = await rustPrepare({
      files: [],
      allFiles: Object.entries(files).map(([p, c]) => ({ path: p, bytes: c.length })),
      repo,
    });
    const { result } = await resolveRustDetailed({
      extractions,
      index: buildIndex(extractions),
      info,
      repo,
    });
    const edges = result.edges.filter((e) => e.src === "sym:src/lib.rs#Item.new");
    expect(edges.some((e) => e.kind === "calls" && e.dst === "sym:src/lib.rs#helper")).toBe(true);
    expect(edges.some((e) => e.kind === "references" && e.dst === "sym:src/lib.rs#Item")).toBe(
      true,
    );
    expect(result.unresolved).toEqual([]);
  });
});
