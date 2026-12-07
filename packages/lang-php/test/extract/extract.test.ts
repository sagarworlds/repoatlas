import { describe, expect, it } from "vitest";
import { extractPhp } from "../../src/extract/index.ts";
import { parseComposerJson } from "../../src/prepare/composer.ts";
import { externalKeyForPhp } from "../../src/resolve/php-names.ts";

describe("parseComposerJson", () => {
  it("reads PSR-4 mappings and required composer packages", () => {
    const json = JSON.stringify({
      autoload: { "psr-4": { "App\\": "src/" } },
      "autoload-dev": { "psr-4": { "App\\Tests\\": ["tests/", "spec/"] } },
      require: { php: "^8.2", "monolog/monolog": "^3.0" },
    });
    const parsed = parseComposerJson(json, "");
    expect(parsed.psr4).toEqual([
      { prefix: "App\\Tests", dirs: ["tests", "spec"] },
      { prefix: "App", dirs: ["src"] },
    ]);
    expect(parsed.requirePackages).toEqual(["monolog/monolog"]);
    expect(externalKeyForPhp("Monolog\\Logger", parsed.requirePackages)).toBe("monolog/monolog");
  });
});

describe("extractPhp", () => {
  it("extracts grouped use, promoted properties, self/static/parent calls, and receiver hints", async () => {
    const content = `<?php
namespace App\\Services;

use App\\Models\\{User, Role as UserRole};

class AuthService extends BaseService {
  public function __construct(private User $user) {
    parent::__construct();
  }

  public function register(): void {
    $this->validate();
    self::helper();
    static::helper();
    $u = new User("ada");
    $u->save();
  }

  private function validate(): void {}
  public static function helper(): void {}
}
`;
    const ex = await extractPhp({ path: "src/Services/AuthService.php", content });
    expect(ex.parseErrors).toBe(0);
    const cls = ex.definitions.find((d) => d.localId === "AuthService");
    expect(cls?.meta?.["php.namespace"]).toBe("App\\Services");
    expect(cls?.meta?.["php.fields"]).toEqual({ user: "User" });
    expect(ex.imports.some((i) => i.specifier === "App\\Models\\User")).toBe(true);
    expect(
      ex.imports.some((i) => i.specifier === "App\\Models\\Role" && i.alias === "UserRole"),
    ).toBe(true);
    expect(ex.references.some((r) => r.name === "save" && r.receiverTypeHint === "User")).toBe(
      true,
    );
    expect(
      ex.references.filter((r) => r.name === "helper" && r.receiverKind === "self").length,
    ).toBe(2);
    expect(ex.references.some((r) => r.name === "__construct" && r.receiverKind === "super")).toBe(
      true,
    );
  });

  it("retains namespace metadata on conditionally defined functions", async () => {
    const content = `<?php
namespace App\\Util;

if (!function_exists('cond_helper')) {
  function cond_helper(): void {}
}
`;
    const ex = await extractPhp({ path: "src/cond.php", content });
    const fn = ex.definitions.find((d) => d.localId === "cond_helper");
    expect(fn?.meta?.["php.namespace"]).toBe("App\\Util");
  });
});
