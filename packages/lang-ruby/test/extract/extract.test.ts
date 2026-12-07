import { describe, expect, it } from "vitest";
import { extractRuby } from "../../src/extract/index.ts";
import { constPathToRelPath } from "../../src/resolve/zeitwerk.ts";

describe("Zeitwerk path mapping", () => {
  it("maps Ruby constant paths to snake_case file paths", () => {
    expect(constPathToRelPath("Admin::UsersController")).toBe("admin/users_controller.rb");
    expect(constPathToRelPath("User")).toBe("user.rb");
  });
});

describe("extractRuby", () => {
  it("applies the bare-identifier local-assignment rule and extracts mixins, super, and requires", async () => {
    const content = `
require "json"
require_relative "./base_model"

class User < BaseModel
  include Auditable

  def self.create(name)
    new(name)
  end

  def save(flag)
    flag
    local_x = 1
    local_x
    bare_call
    self.validate
    super
    u = Admin::User.new("ada")
    u.touch
  end

  def validate; end
end
`;
    const ex = await extractRuby({ path: "app/models/user.rb", content });
    expect(ex.parseErrors).toBe(0);

    expect(ex.imports).toHaveLength(2);
    expect(ex.definitions.find((d) => d.localId === "User.create")?.meta?.isStatic).toBe(true);

    const callNames = ex.references.filter((r) => r.kind === "call").map((r) => r.name);
    // `flag` (parameter) and `local_x` (assigned before read) are NOT calls
    expect(callNames).not.toContain("flag");
    expect(callNames).not.toContain("local_x");
    // `bare_call` (unassigned bare identifier), `validate`, `save` (super), `touch` ARE calls
    expect(callNames).toContain("bare_call");
    expect(callNames).toContain("validate");
    expect(callNames).toContain("save");
    expect(
      ex.references.some((r) => r.name === "touch" && r.receiverTypeHint === "Admin::User"),
    ).toBe(true);
    expect(ex.references.some((r) => r.kind === "implements" && r.name === "Auditable")).toBe(true);
  });

  it("extracts singleton_class (class << self) methods, bare calls, super, and mixins", async () => {
    const content = `
class Account
  class << self
    include ClassMixins

    def build
      bare_setup
      super
    end
  end
end
`;
    const ex = await extractRuby({ path: "app/models/account.rb", content });
    const build = ex.definitions.find((d) => d.name === "build");
    expect(build?.meta?.isStatic).toBe(true);
    expect(
      ex.references.some(
        (r) => r.name === "bare_setup" && r.fromLocalId === build?.localId && r.kind === "call",
      ),
    ).toBe(true);
    expect(
      ex.references.some(
        (r) => r.name === "build" && r.receiverKind === "super" && r.fromLocalId === build?.localId,
      ),
    ).toBe(true);
    expect(ex.references.some((r) => r.kind === "implements" && r.name === "ClassMixins")).toBe(
      true,
    );
  });
});
