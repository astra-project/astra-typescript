import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..");
const UPSTREAM = resolve(ROOT, "upstream/astra-tools");
const SCRIPT = "scripts/generate-report-contract.mjs";

describe("pinned report contract", () => {
  it("checks generated TypeScript against the initialized submodule", () => {
    expect(() => execFileSync(process.execPath, [SCRIPT, "--check"], {
      cwd: ROOT,
      stdio: "pipe",
    })).not.toThrow();
  });

  it("pins both upstream checkouts and uses the spec release named by the report fixtures", () => {
    for (const path of ["upstream/astra-tools", "upstream/astra-spec"]) {
      const pin = execFileSync("git", ["rev-parse", `:${path}`], { cwd: ROOT, encoding: "utf8" }).trim();
      const head = execFileSync("git", ["-C", path, "rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
      expect(pin).toBe(head);
    }
    const fixtures = JSON.parse(readFileSync(resolve(UPSTREAM, "tests/report-fixtures/manifest.json"), "utf8"));
    const schema = JSON.parse(readFileSync(resolve(ROOT, "upstream/astra-spec/project/jsonschema/analysis.schema.json"), "utf8"));
    expect(schema.$comment).toBe(`analysis schema version ${fixtures.specification.release}`);
  });

  it("explains how to initialize a missing submodule", () => {
    const place = mkdtempSync(resolve(tmpdir(), "astra-report-uninitialized-"));
    try {
      mkdirSync(resolve(place, "scripts"));
      copyFileSync(resolve(ROOT, SCRIPT), resolve(place, SCRIPT));
      expect(() => execFileSync(process.execPath, [SCRIPT, "--check"], {
        cwd: place, stdio: "pipe",
      })).toThrow("git submodule update --init upstream/astra-tools");
    } finally {
      rmSync(place, { recursive: true, force: true });
    }
  });
});
