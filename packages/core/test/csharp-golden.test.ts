import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { csharpPlugin } from "@repoatlas/lang-csharp";
import { beforeAll, describe, expect, it } from "vitest";
import { createDefaultRegistry, type PipelineResult } from "../src/index.ts";
import { assertGolden, loadExpected } from "./golden-assert.ts";
import { analyzeDir, FIXTURES_DIR, withoutTimings } from "./support.ts";

const CSHARP_REPO = join(FIXTURES_DIR, "csharp", "repo");
const CSHARP_EXPECTED = join(FIXTURES_DIR, "csharp", "expected-edges.json");
const plugins = [...createDefaultRegistry().plugins];

function csharpFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...csharpFiles(abs));
    else if (name.endsWith(".cs")) out.push(abs);
  }
  return out;
}

describe("pipeline over the csharp fixture", () => {
  let result: PipelineResult;

  beforeAll(async () => {
    result = await analyzeDir(CSHARP_REPO, plugins);
  }, 120_000);

  it("satisfies expected-edges.json", () => {
    assertGolden(loadExpected(CSHARP_EXPECTED), result);
  });

  it("drops no edges and records no plugin errors", () => {
    expect(result.stats.droppedInvalidEdges).toBe(0);
    expect(result.stats.pluginErrors).toEqual([]);
  });

  it("has csharp reference statistics with a tier 1 plugin", () => {
    const cs = result.stats.languages.csharp;
    expect(cs?.pluginTier).toBe(1);
    expect(cs?.references?.total).toBeGreaterThan(0);
  });

  it("keeps name-match edges rare", () => {
    const { edgesByConfidence: c } = result.stats;
    const total = c.exact + c.inferred + c["name-match"];
    expect(c["name-match"] / total).toBeLessThan(0.2);
  });

  it("has every csharp file as a file node", () => {
    const files = new Set(result.nodes.filter((n) => n.kind === "file").map((n) => n.id));
    expect(files.size).toBe(csharpFiles(CSHARP_REPO).length);
  });

  it("is deterministic across runs", async () => {
    const again = await analyzeDir(CSHARP_REPO, plugins);
    expect(JSON.stringify(withoutTimings(again))).toBe(JSON.stringify(withoutTimings(result)));
  }, 60_000);
});

describe("csharp plugin over every fixture file", () => {
  it("never throws and produces unique definition ids", async () => {
    for (const abs of csharpFiles(CSHARP_REPO)) {
      const content = readFileSync(abs, "utf8");
      const path = relative(CSHARP_REPO, abs).split(sep).join("/");
      const ex = await csharpPlugin.extract(
        { path, content, language: "csharp", bytes: Buffer.byteLength(content) },
        {},
      );
      expect(ex?.language).toBe("csharp");
      const ids = ex?.definitions.map((d) => d.localId) ?? [];
      expect(new Set(ids).size, abs).toBe(ids.length);
    }
  });
});
