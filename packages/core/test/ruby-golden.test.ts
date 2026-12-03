import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { rubyPlugin } from "@repoatlas/lang-ruby";
import { beforeAll, describe, expect, it } from "vitest";
import { createDefaultRegistry, type PipelineResult } from "../src/index.ts";
import { assertGolden, loadExpected } from "./golden-assert.ts";
import { analyzeDir, FIXTURES_DIR, withoutTimings } from "./support.ts";

const RUBY_REPO = join(FIXTURES_DIR, "ruby", "repo");
const RUBY_EXPECTED = join(FIXTURES_DIR, "ruby", "expected-edges.json");
const plugins = [...createDefaultRegistry().plugins];

function rubyFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...rubyFiles(abs));
    else if (name.endsWith(".rb")) out.push(abs);
  }
  return out;
}

describe("pipeline over the ruby fixture", () => {
  let result: PipelineResult;

  beforeAll(async () => {
    result = await analyzeDir(RUBY_REPO, plugins);
  }, 120_000);

  it("satisfies expected-edges.json", () => {
    assertGolden(loadExpected(RUBY_EXPECTED), result);
  });

  it("drops no edges and records no plugin errors", () => {
    expect(result.stats.droppedInvalidEdges).toBe(0);
    expect(result.stats.pluginErrors).toEqual([]);
  });

  it("has ruby reference statistics with a tier 1 plugin", () => {
    const rb = result.stats.languages.ruby;
    expect(rb?.pluginTier).toBe(1);
    expect(rb?.references?.total).toBeGreaterThan(0);
  });

  it("sets meta.mixin on include/extend edges", () => {
    const mixinEdge = result.edges.find(
      (e) =>
        e.src === "sym:app/models/base_model.rb#BaseModel" &&
        e.dst === "sym:app/models/concerns/auditable.rb#Auditable" &&
        e.kind === "extends",
    );
    expect(mixinEdge?.meta?.mixin).toBe(true);
  });

  it("has every ruby file as a file node", () => {
    const files = new Set(result.nodes.filter((n) => n.kind === "file").map((n) => n.id));
    expect(files.size).toBe(rubyFiles(RUBY_REPO).length);
  });

  it("is deterministic across runs", async () => {
    const again = await analyzeDir(RUBY_REPO, plugins);
    expect(JSON.stringify(withoutTimings(again))).toBe(JSON.stringify(withoutTimings(result)));
  }, 60_000);
});

describe("ruby plugin over every fixture file", () => {
  it("never throws and produces unique definition ids", async () => {
    for (const abs of rubyFiles(RUBY_REPO)) {
      const content = readFileSync(abs, "utf8");
      const path = relative(RUBY_REPO, abs).split(sep).join("/");
      const ex = await rubyPlugin.extract(
        { path, content, language: "ruby", bytes: Buffer.byteLength(content) },
        {},
      );
      expect(ex?.language).toBe("ruby");
      const ids = ex?.definitions.map((d) => d.localId) ?? [];
      expect(new Set(ids).size, abs).toBe(ids.length);
    }
  });
});
