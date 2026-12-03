import type { RepoView, SymbolIndex } from "@repoatlas/plugin-api";
import type { FileExtraction, GraphNode } from "@repoatlas/schema";
import { fileId, symbolId } from "@repoatlas/schema";
import { describe, expect, it } from "vitest";
import { extractCSharp } from "../../src/extract/index.ts";
import { csharpPrepare } from "../../src/prepare/index.ts";
import { resolveCSharpDetailed } from "../../src/resolve/index.ts";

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
        language: "csharp",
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

describe("resolveCSharpDetailed", () => {
  it("resolves global usings, nested namespaces, overload arg types, and call chains", async () => {
    const files: Record<string, string> = {
      "App.csproj": `<Project><ItemGroup><PackageReference Include="Serilog" /></ItemGroup></Project>`,
      "GlobalUsings.cs": `global using App.Data;`,
      "Data/UserRepo.cs": `
namespace App.Data;
public class User {
  public void Save() {}
}
public class UserRepo {
  public User Find(int id) => new User();
  public User Find(string email) => new User();
}
`,
      "Services/Runner.cs": `
using Serilog;
namespace App.Services;
public class Runner {
  private readonly UserRepo _repo;
  public void Run() {
    _repo.Find(42).Save();
    Log.Information("ok");
  }
}
`,
    };
    const extractions = await Promise.all(
      Object.entries(files)
        .filter(([p]) => p.endsWith(".cs"))
        .map(([p, content]) => extractCSharp({ path: p, content })),
    );
    const repo = buildRepoView(files);
    const info = await csharpPrepare({
      files: [],
      allFiles: Object.entries(files).map(([p, c]) => ({ path: p, bytes: c.length })),
      repo,
    });
    const { result } = await resolveCSharpDetailed({
      extractions,
      index: buildIndex(extractions),
      info,
      repo,
    });

    const runId = "sym:Services/Runner.cs#Runner.Run";
    const calls = result.edges.filter((e) => e.src === runId && e.kind === "calls");
    expect(calls.some((e) => e.dst === "sym:Data/UserRepo.cs#UserRepo.Find")).toBe(true);
    expect(calls.some((e) => e.dst === "sym:Data/UserRepo.cs#User.Save")).toBe(true);
    expect(calls.some((e) => e.dst.startsWith("ext:"))).toBe(false);
    expect(
      result.imports.some(
        (e) => e.src === "file:Services/Runner.cs" && e.dst === "ext:nuget:Serilog",
      ),
    ).toBe(true);
    expect(result.unresolved).toEqual([]);
  });
});
