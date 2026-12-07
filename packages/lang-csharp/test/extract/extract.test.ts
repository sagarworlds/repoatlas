import { describe, expect, it } from "vitest";
import { extractCSharp } from "../../src/extract/index.ts";

describe("extractCSharp", () => {
  it("extracts file-scoped and block-scoped namespaces, partial classes, usings, calls, and skips properties/local functions", async () => {
    const content = `
global using System.Collections.Generic;
using App.Models;
using ModelAlias = App.Models.User;
using static App.Helpers.MathUtil;

namespace App.Services;

public partial class UserService : BaseService, IUserService {
  private readonly UserRepo _repo;
  public string Title { get; set; }

  public UserService(UserRepo repo) : base(repo) {
    _repo = repo;
  }

  public async Task<User> GetAsync(int id) {
    void LocalHelper() {}
    this.Save();
    base.Log();
    var u = new User("a");
    User u2 = new("b");
    u?.Touch();
    _repo.Find(id).Save();
    return u2;
  }

  private void Save() {}
}
`;
    const ex = await extractCSharp({ path: "src/UserService.cs", content });
    expect(ex.parseErrors).toBe(0);

    const cls = ex.definitions.find((d) => d.localId === "UserService");
    expect(cls?.kind).toBe("class");
    expect(cls?.meta?.partial).toBe(true);
    expect(cls?.meta?.["cs.namespace"]).toBe("App.Services");
    expect(cls?.meta?.["cs.fields"]).toEqual({ _repo: "UserRepo" });

    // Properties and local functions are excluded in v1
    expect(ex.definitions.find((d) => d.name === "Title")).toBeUndefined();
    expect(ex.definitions.find((d) => d.name === "LocalHelper")).toBeUndefined();

    const ctor = ex.definitions.find((d) => d.localId === "UserService.UserService");
    expect(ctor?.meta?.isConstructor).toBe(true);
    expect(ctor?.meta?.["cs.params"]).toBe(1);

    const getAsync = ex.definitions.find((d) => d.localId === "UserService.GetAsync");
    expect(getAsync?.meta?.isAsync).toBe(true);
    expect(getAsync?.meta?.["cs.returns"]).toBe("Task");

    expect(ex.imports.some((i) => i.specifier === "App.Models" && i.kind === "wildcard")).toBe(
      true,
    );
    expect(
      ex.imports.some((i) => i.specifier === "App.Models.User" && i.alias === "ModelAlias"),
    ).toBe(true);

    const refs = ex.references;
    expect(
      refs.some((r) => r.kind === "call" && r.name === "Save" && r.receiverKind === "self"),
    ).toBe(true);
    expect(
      refs.some((r) => r.kind === "call" && r.name === "Log" && r.receiverKind === "super"),
    ).toBe(true);
    expect(
      refs.some((r) => r.kind === "call" && r.name === "base" && r.receiverKind === "super"),
    ).toBe(true);
    expect(
      refs.some((r) => r.kind === "call" && r.name === "Touch" && r.receiverTypeHint === "User"),
    ).toBe(true);
    expect(refs.filter((r) => r.kind === "instantiate" && r.name === "User").length).toBe(2);
    expect(refs.some((r) => r.kind === "extends" && r.name === "BaseService")).toBe(true);
    expect(refs.some((r) => r.kind === "extends" && r.name === "IUserService")).toBe(true);
  });

  it("handles syntax errors without throwing", async () => {
    const ex = await extractCSharp({
      path: "src/Broken.cs",
      content: "namespace App; public class Broken { void M( { ",
    });
    expect(ex.parseErrors).toBeGreaterThan(0);
    expect(ex.language).toBe("csharp");
  });

  it("extracts types, fields, and methods inside #if/#elif/#else preprocessor blocks", async () => {
    const content = `
#if DEBUG
namespace Demo.Debug {
  public class Guarded {
    #if EXTRA
    private UserRepo _tag;
    public void Alpha() {}
    #else
    public void Beta() {}
    #endif
  }
}
#endif
`;
    const ex = await extractCSharp({ path: "src/Guarded.cs", content });
    const cls = ex.definitions.find((d) => d.localId === "Guarded");
    expect(cls?.meta?.["cs.namespace"]).toBe("Demo.Debug");
    expect(cls?.meta?.["cs.fields"]).toEqual({ _tag: "UserRepo" });
    const alpha = ex.definitions.find((d) => d.localId === "Guarded.Alpha");
    const beta = ex.definitions.find((d) => d.localId === "Guarded.Beta");
    expect(alpha?.parentLocalId).toBe("Guarded");
    expect(beta?.parentLocalId).toBe("Guarded");
    expect(alpha?.meta?.["cs.namespace"]).toBe("Demo.Debug");
  });
});
