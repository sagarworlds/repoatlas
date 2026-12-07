import type { RepoView, SymbolIndex } from "@repoatlas/plugin-api";
import type { FileExtraction, GraphNode } from "@repoatlas/schema";
import { fileId, symbolId } from "@repoatlas/schema";
import { describe, expect, it } from "vitest";
import { extractRuby } from "../../src/extract/index.ts";
import { rubyPrepare } from "../../src/prepare/index.ts";
import { resolveRubyDetailed } from "../../src/resolve/index.ts";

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
        language: "ruby",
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

describe("resolveRubyDetailed", () => {
  it("handles cyclic mixin hierarchies without exponential recursion", async () => {
    const files: Record<string, string> = {
      "app/models/cycles.rb": `
module M3
  def ping
  end
end

module M1
  include M2
  include M3
  def work
    ping
  end
end

module M2
  include M1
  include M3
end
`,
    };
    const extractions = await Promise.all(
      Object.entries(files).map(([p, content]) => extractRuby({ path: p, content })),
    );
    const repo = buildRepoView(files);
    const info = await rubyPrepare({
      files: [],
      allFiles: Object.entries(files).map(([p, c]) => ({ path: p, bytes: c.length })),
      repo,
    });
    const { result } = await resolveRubyDetailed({
      extractions,
      index: buildIndex(extractions),
      info,
      repo,
    });
    expect(
      result.edges.some(
        (e) =>
          e.src === "sym:app/models/cycles.rb#M1.work" &&
          e.dst === "sym:app/models/cycles.rb#M3.ping",
      ),
    ).toBe(true);
  });

  it("skips bogus ext:rubygems:. nodes for unresolved require_relative and resolves chained User.new().save", async () => {
    const files: Record<string, string> = {
      "app/models/user.rb": `
class User
  def initialize(name)
  end
  def save
  end
end
`,
      "app/services/signup.rb": `
require "json"
require_relative "./missing"
require_relative "../shared/missing"

class Signup
  def call
    User.new("ada").save
  end
end
`,
    };
    const extractions = await Promise.all(
      Object.entries(files).map(([p, content]) => extractRuby({ path: p, content })),
    );
    const repo = buildRepoView(files);
    const info = await rubyPrepare({
      files: [],
      allFiles: Object.entries(files).map(([p, c]) => ({ path: p, bytes: c.length })),
      repo,
    });
    const { result } = await resolveRubyDetailed({
      extractions,
      index: buildIndex(extractions),
      info,
      repo,
    });
    expect(result.externals.some((n) => n.name === "." || n.name === "..")).toBe(false);
    expect(
      result.edges.some(
        (e) =>
          e.src === "sym:app/services/signup.rb#Signup.call" &&
          e.dst === "sym:app/models/user.rb#User.save",
      ),
    ).toBe(true);
  });
});
