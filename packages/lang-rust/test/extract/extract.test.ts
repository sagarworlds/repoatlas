import { describe, expect, it } from "vitest";
import { extractRust } from "../../src/extract/index.ts";
import { parseCargoToml } from "../../src/prepare/cargo.ts";

describe("parseCargoToml", () => {
  it("extracts crate name, identName, lib/bin paths, and dependencies", () => {
    const toml = `
[package]
name = "my-service"
version = "0.1.0"

[lib]
path = "src/custom_lib.rs"

[[bin]]
name = "cli"

[dependencies]
serde-json = "1.0"
my_alias = { package = "tokio-util", version = "0.7" }
`;
    const parsed = parseCargoToml(toml, "crates/svc");
    expect(parsed.crate).toEqual({
      name: "my-service",
      identName: "my_service",
      rootDir: "crates/svc",
      libPath: "crates/svc/src/custom_lib.rs",
      binPaths: ["crates/svc/src/bin/cli.rs"],
    });
    expect(parsed.dependencies).toEqual([
      { identName: "my_alias", packageName: "tokio-util" },
      { identName: "serde_json", packageName: "serde-json" },
    ]);
  });
});

describe("extractRust", () => {
  it("extracts structs, traits, impl methods, flattened use trees, and skips macros", async () => {
    const content = `
use crate::models::{User, Role as UserRole};
use super::helper::*;

pub struct User {
  repo: UserRepo,
}

impl User {
  pub fn new(repo: UserRepo) -> Self { Self { repo } }
  pub fn save(&self) {
    self.validate();
    println!("saved");
  }
  fn validate(&self) {}
}
`;
    const ex = await extractRust({ path: "src/user.rs", content });
    expect(ex.parseErrors).toBe(0);
    expect(ex.definitions.find((d) => d.localId === "User")?.kind).toBe("class");
    expect(ex.definitions.find((d) => d.localId === "User.save")?.kind).toBe("method");
    expect(ex.definitions.find((d) => d.localId === "User.save")?.parentLocalId).toBe("User");
    expect(ex.definitions.find((d) => d.localId === "User.new")?.meta?.isStatic).toBe(true);
    expect(ex.imports.some((i) => i.specifier === "crate::models::User")).toBe(true);
    expect(
      ex.imports.some((i) => i.specifier === "crate::models::Role" && i.alias === "UserRole"),
    ).toBe(true);
    expect(ex.imports.some((i) => i.specifier === "super::helper" && i.kind === "wildcard")).toBe(
      true,
    );
    // Macros are excluded in v1
    expect(ex.references.some((r) => r.name === "println")).toBe(false);
    expect(
      ex.references.some(
        (r) => r.kind === "call" && r.name === "validate" && r.receiverKind === "self",
      ),
    ).toBe(true);
  });
});
