import { csharpPlugin } from "@repoatlas/lang-csharp";
import { goPlugin } from "@repoatlas/lang-go";
import { javaPlugin } from "@repoatlas/lang-java";
import { phpPlugin } from "@repoatlas/lang-php";
import { pythonPlugin } from "@repoatlas/lang-python";
import { rubyPlugin } from "@repoatlas/lang-ruby";
import { rustPlugin } from "@repoatlas/lang-rust";
import { typescriptPlugin } from "@repoatlas/lang-typescript";
import { createRegistry, type PluginRegistry } from "./registry.ts";

/** The plugins shipped with RepoAtlas. Add new `lang-*` plugins here (order = priority). */
export function createDefaultRegistry(): PluginRegistry {
  return createRegistry([
    typescriptPlugin,
    pythonPlugin,
    goPlugin,
    javaPlugin,
    csharpPlugin,
    rustPlugin,
    phpPlugin,
    rubyPlugin,
  ]);
}
