import { describe, expect, it } from "vitest";
import { csprojPackageIds, isPlainPackageId } from "../../src/prepare/csproj.ts";
import { externalKeyFor } from "../../src/resolve/csharp-names.ts";

describe("csprojPackageIds", () => {
  it("extracts PackageReference and PackageVersion ids safely", () => {
    const xml = `
      <Project Sdk="Microsoft.NET.Sdk">
        <!-- <PackageReference Include="Fake.Commented" Version="1.0.0" /> -->
        <ItemGroup>
          <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
          <PackageReference Include='Serilog.Sinks.Console' Version="5.0.0" />
          <PackageReference Include="$(DynamicPkg)" />
          <PackageVersion Include="Microsoft.Extensions.Logging" Version="8.0.0" />
        </ItemGroup>
      </Project>
    `;
    expect(csprojPackageIds(xml)).toEqual([
      "Microsoft.Extensions.Logging",
      "Newtonsoft.Json",
      "Serilog.Sinks.Console",
    ]);
  });

  it("rejects malformed or templated package ids", () => {
    expect(isPlainPackageId("Newtonsoft.Json")).toBe(true);
    expect(isPlainPackageId("$(Var)")).toBe(false);
    expect(isPlainPackageId("")).toBe(false);
    expect(isPlainPackageId(".Leading")).toBe(false);
  });
});

describe("externalKeyFor", () => {
  it("prefers longest declared package id, groups System/Microsoft under dotnet", () => {
    const pkgs = ["Newtonsoft.Json", "Microsoft.Extensions.Logging"];
    expect(externalKeyFor("Newtonsoft.Json.Linq", pkgs)).toBe("Newtonsoft.Json");
    expect(externalKeyFor("Microsoft.Extensions.Logging.Abstractions", pkgs)).toBe(
      "Microsoft.Extensions.Logging",
    );
    expect(externalKeyFor("System.Collections.Generic", pkgs)).toBe("dotnet");
    expect(externalKeyFor("Microsoft.AspNetCore.Mvc", pkgs)).toBe("dotnet");
    expect(externalKeyFor("Polly.Retry", pkgs)).toBe("Polly.Retry");
  });
});
