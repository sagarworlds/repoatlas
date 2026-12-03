import { describe, expect, it } from "vitest";
import { ANALYZER_VERSION } from "./version.ts";

describe("ANALYZER_VERSION", () => {
  // Bump it (and this test) whenever the pipeline produces different output for the same
  // input. Version 3: C#, Rust, PHP and Ruby support (M5).
  it("is pinned so that stored pre-M5 analyses are recomputed", () => {
    expect(ANALYZER_VERSION).toBe("3");
  });
});
