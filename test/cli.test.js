/**
 * test/cli.test.js - Unit tests for src/cli.js
 *
 * Covers flag parsing: --budget, --mode, --depth, --include, --exclude,
 * --stdout, --help, --version, --no-redact, plus validation errors.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, DEFAULT_BUDGET, DEFAULT_DEPTH, DEFAULT_MODE } from "../src/cli.js";

describe("parseArgs - defaults", () => {
  it("returns defaults with no args", () => {
    const config = parseArgs([]);
    assert.strictEqual(config.budget, DEFAULT_BUDGET);
    assert.strictEqual(config.mode, DEFAULT_MODE);
    assert.strictEqual(config.depth, DEFAULT_DEPTH);
    assert.deepStrictEqual(config.include, []);
    assert.deepStrictEqual(config.exclude, []);
    assert.strictEqual(config.stdout, false);
    assert.strictEqual(config.out, null);
    assert.strictEqual(config.redact, true);
    assert.strictEqual(config.directory, ".");
    assert.strictEqual(config.help, false);
    assert.strictEqual(config.version, false);
  });
});

describe("parseArgs - boolean flags", () => {
  it("parses --stdout / -s", () => {
    assert.strictEqual(parseArgs(["--stdout"]).stdout, true);
    assert.strictEqual(parseArgs(["-s"]).stdout, true);
  });

  it("parses --no-redact", () => {
    assert.strictEqual(parseArgs(["--no-redact"]).redact, false);
  });

  it("parses --help / -h", () => {
    assert.strictEqual(parseArgs(["--help"]).help, true);
    assert.strictEqual(parseArgs(["-h"]).help, true);
  });

  it("parses --version / -v", () => {
    assert.strictEqual(parseArgs(["--version"]).version, true);
    assert.strictEqual(parseArgs(["-v"]).version, true);
  });
});

describe("parseArgs - valued flags", () => {
  it("parses --budget / -b", () => {
    assert.strictEqual(parseArgs(["--budget", "12000"]).budget, 12000);
    assert.strictEqual(parseArgs(["-b", "5000"]).budget, 5000);
    assert.strictEqual(parseArgs(["--budget=8000"]).budget, 8000);
  });

  it("parses --mode / -m", () => {
    assert.strictEqual(parseArgs(["--mode", "arch"]).mode, "arch");
    assert.strictEqual(parseArgs(["-m", "audit"]).mode, "audit");
    assert.strictEqual(parseArgs(["--mode=onboard"]).mode, "onboard");
  });

  it("parses --depth / -d", () => {
    assert.strictEqual(parseArgs(["--depth", "2"]).depth, 2);
    assert.strictEqual(parseArgs(["-d", "6"]).depth, 6);
  });

  it("parses --include as comma-separated list", () => {
    const config = parseArgs(["--include", "src/auth.js,docker-compose.yml"]);
    assert.deepStrictEqual(config.include, ["src/auth.js", "docker-compose.yml"]);
  });

  it("parses --exclude as comma-separated list", () => {
    const config = parseArgs(["--exclude", "*.test.js,tmp,dist"]);
    assert.deepStrictEqual(config.exclude, ["*.test.js", "tmp", "dist"]);
  });

  it("parses --out / -o", () => {
    assert.strictEqual(parseArgs(["--out", "repopulse.md"]).out, "repopulse.md");
    assert.strictEqual(parseArgs(["-o", "bundle.md"]).out, "bundle.md");
  });

  it("parses positional directory argument", () => {
    assert.strictEqual(parseArgs(["/some/project"]).directory, "/some/project");
  });
});

describe("parseArgs - combinations", () => {
  it("parses a realistic combined invocation", () => {
    const config = parseArgs([
      "--mode",
      "audit",
      "--budget",
      "12000",
      "--depth",
      "3",
      "--include",
      "src/auth.js",
      "--exclude",
      "*.test.js",
      "--stdout",
      "--out",
      "audit.md",
      "--no-redact",
      "./my-repo",
    ]);
    assert.strictEqual(config.mode, "audit");
    assert.strictEqual(config.budget, 12000);
    assert.strictEqual(config.depth, 3);
    assert.deepStrictEqual(config.include, ["src/auth.js"]);
    assert.deepStrictEqual(config.exclude, ["*.test.js"]);
    assert.strictEqual(config.stdout, true);
    assert.strictEqual(config.out, "audit.md");
    assert.strictEqual(config.redact, false);
    assert.strictEqual(config.directory, "./my-repo");
  });
});

describe("parseArgs - validation", () => {
  it("rejects invalid mode", () => {
    assert.throws(() => parseArgs(["--mode", "bogus"]), /Invalid --mode/);
  });

  it("rejects non-integer budget", () => {
    assert.throws(() => parseArgs(["--budget", "abc"]), /--budget must be an integer/);
    assert.throws(() => parseArgs(["--budget", "-5"]), /--budget must be a positive integer/);
    assert.throws(() => parseArgs(["--budget", "0"]), /--budget must be a positive integer/);
  });

  it("rejects non-integer depth", () => {
    assert.throws(() => parseArgs(["--depth", "2.5"]), /--depth must be an integer/);
  });

  it("rejects missing value for valued flag", () => {
    assert.throws(() => parseArgs(["--budget"]), /Missing value/);
  });

  it("rejects unknown flags", () => {
    assert.throws(() => parseArgs(["--unknown-flag"]), /Unknown flag/);
  });
});

describe("parseArgs - exported constants", () => {
  it("DEFAULT_BUDGET is 8000", () => {
    assert.strictEqual(DEFAULT_BUDGET, 8000);
  });
  it("DEFAULT_DEPTH is 4", () => {
    assert.strictEqual(DEFAULT_DEPTH, 4);
  });
  it("DEFAULT_MODE is onboard", () => {
    assert.strictEqual(DEFAULT_MODE, "onboard");
  });
});
