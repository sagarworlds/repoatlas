import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.ts";
import { get, makeRepoDir, makeTestApp, startAnalysis } from "./support.ts";

describe("web frontend serving", () => {
  it("serves index.html for unknown non-API GET routes, but API 404s stay JSON and /api?x=1 is treated as API", async () => {
    const web = await makeRepoDir({
      "index.html": "<!doctype html><title>atlas</title>",
      "app.js": "1",
    });
    const t = await makeTestApp({
      env: {
        WEB_DIST_DIR: web.dir,
        RATE_LIMIT_GENERAL_MAX: "5",
        RATE_LIMIT_GENERAL_WINDOW_MS: "60000",
      },
    });
    try {
      const root = await get(t, "/");
      expect(root.statusCode).toBe(200);
      expect(root.body).toContain("<title>atlas</title>");
      const deepLink = await get(t, "/analysis/an_123/map");
      expect(deepLink.statusCode).toBe(200);
      expect(deepLink.body).toContain("<title>atlas</title>");
      expect((await get(t, "/app.js")).statusCode).toBe(200);
      const api = await get(t, "/api/nope");
      expect(api.statusCode).toBe(404);
      expect(api.json().error.code).toBe("NOT_FOUND");
      const apiQuery = await get(t, "/api?x=1");
      expect(apiQuery.statusCode).toBe(404);
      expect(apiQuery.json().error.code).toBe("NOT_FOUND");
      const limited = await get(t, "/nonexistent-route");
      expect(limited.statusCode).toBe(429);
    } finally {
      await t.cleanup();
      await web.cleanup();
    }
  });
});

describe("parseConfig whitespace handling", () => {
  it("treats whitespace-only env vars as unset", () => {
    const cfg = parseConfig(
      { GITHUB_TOKEN: "   ", EXTRACT_WORKERS: "   ", PORT: "   ", ANALYSIS_CONCURRENCY: " \t " },
      "/tmp/repoatlas",
    );
    expect(cfg.githubToken).toBeUndefined();
    expect(cfg.extractWorkers).toBeUndefined();
    expect(cfg.port).toBe(4000);
    expect(cfg.analysisConcurrency).toBe(2);
  });
});

describe("analysis timeout", () => {
  it("fails the analysis with TIMEOUT when the wall-clock limit is exceeded", async () => {
    const t = await makeTestApp({ env: { ANALYSIS_TIMEOUT_MS: "5" } });
    try {
      t.fetcher.resolveImpl = async (req) => {
        await new Promise((r) => setTimeout(r, 40));
        return { commitSha: "c".repeat(40), ref: req.ref ?? "main" };
      };
      // POST itself is not limited by the analysis timeout; only the job is.
      const { json } = await startAnalysis(t);
      await t.jobs.idle();
      const body = (await get(t, `/api/analyses/${String(json.id)}`)).json();
      expect(body.status).toBe("failed");
      expect(body.error.code).toBe("TIMEOUT");
    } finally {
      await t.cleanup();
    }
  });
});
