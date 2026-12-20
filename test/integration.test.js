/**
 * test/integration.test.js - End-to-end CLI execution test.
 *
 * Runs bin/repopulse.js against a temporary project directory and verifies:
 *   - Directory tree generation
 *   - Priority file selection (tier-1 manifests always present)
 *   - Secret redaction (env values + regex secrets removed)
 *   - --out file output
 *
 * Spawns the real CLI as a child process so the whole pipeline is exercised.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { writeFile, mkdir, rm, readFile } from "node:fs/promises";
import { createTempDir } from "./helpers.js";

const BIN = join(process.cwd(), "bin", "repopulse.js");

describe("repopulse CLI - integration", () => {
  it("generates a token-budgeted, secret-redacted bundle and writes --out file", async () => {
    const dir = await createTempDir();
    try {
      // Build a realistic mini project.
      await mkdir(join(dir, "src"), { recursive: true });
      await mkdir(join(dir, "src", "auth"), { recursive: true });
      await mkdir(join(dir, ".github", "workflows"), { recursive: true });

      await writeFile(join(dir, "package.json"), '{"name":"demo","version":"1.0.0"}');
      await writeFile(join(dir, "README.md"), "# Demo App\nA demo project.");
      await writeFile(
        join(dir, ".github/workflows/ci.yml"),
        "name: CI\non: [push]\njobs: { build: { runs-on: ubuntu-latest } }\n",
      );
      await writeFile(join(dir, "src", "app.js"), "const app = require('./auth/login');\napp.start();");
      await writeFile(
        join(dir, "src", "auth", "login.js"),
        "const GITHUB_TOKEN = 'ghp_" + "x".repeat(36) + "';\nexport function login() {}\n",
      );
      await writeFile(join(dir, ".env"), "STRIPE_KEY=sk_live_" + "y".repeat(24) + "\n");
      await writeFile(join(dir, "package-lock.json"), "{}"); // should be excluded

      const outFile = join(dir, "repopulse.md");

      const result = spawnSync(process.execPath, [BIN, dir, "--out", outFile], {
        encoding: "utf8",
        cwd: process.cwd(),
      });

      assert.strictEqual(result.status, 0, `CLI failed:\n${result.stderr}`);

      // --- Check --out file was written ---
      const bundle = await readFile(outFile, "utf8");
      assert.ok(bundle.length > 0, "bundle is non-empty");
      assert.ok(bundle.includes("# repopulse bundle"), "bundle has header");
      assert.ok(bundle.includes("Directory Tree"), "bundle has tree section");
      assert.ok(bundle.includes("Prioritized Core Files"), "bundle has files section");
      assert.ok(bundle.includes("onboard"), "default mode is onboard");
      assert.ok(bundle.includes("package.json"), "tier-1 manifest included");
      assert.ok(bundle.includes("README.md"), "tier-1 readme included");
      assert.ok(!bundle.includes("package-lock.json"), "lockfile excluded");

      // --- Check secret redaction happened ---
      assert.ok(!bundle.includes("sk_live_" + "y".repeat(24)), "stripe key redacted");
      assert.ok(!bundle.includes("ghp_" + "x".repeat(36)), "github token redacted");
      assert.ok(bundle.includes("[REDACTED:"), "redaction markers present");
      assert.ok(bundle.includes("🔒") || result.stderr.includes("🔒"), "redaction reported");

      // --- Check tree shows structure ---
      assert.ok(bundle.includes("src"), "tree includes src");
      assert.ok(bundle.includes("auth"), "tree includes auth folder");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("supports --stdout flag", async () => {
    const dir = await createTempDir();
    try {
      await writeFile(join(dir, "package.json"), '{"name":"stdout-demo"}');
      await writeFile(join(dir, "index.js"), "console.log('hi');");

      const result = spawnSync(process.execPath, [BIN, dir, "--stdout", "--no-redact"], {
        encoding: "utf8",
        cwd: process.cwd(),
      });

      assert.strictEqual(result.status, 0);
      assert.ok(result.stdout.includes("# repopulse bundle"), "stdout has bundle");
      assert.ok(result.stdout.includes("package.json"), "stdout includes package.json");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("supports --mode arch and --budget flags", async () => {
    const dir = await createTempDir();
    try {
      await writeFile(join(dir, "package.json"), '{"name":"mode-demo"}');
      await writeFile(join(dir, "main.js"), "console.log(1);");

      const result = spawnSync(
        process.execPath,
        [BIN, dir, "--mode", "arch", "--budget", "4000", "--stdout", "--no-redact"],
        { encoding: "utf8", cwd: process.cwd() },
      );

      assert.strictEqual(result.status, 0);
      assert.ok(result.stdout.includes("arch"), "arch mode selected");
      assert.ok(
        result.stdout.includes("4,000") || result.stdout.includes("4000"),
        "budget reflected",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("exits non-zero on invalid flags", async () => {
    const dir = await createTempDir();
    try {
      const result = spawnSync(process.execPath, [BIN, dir, "--bogus"], {
        encoding: "utf8",
        cwd: process.cwd(),
      });
      assert.ok(result.status !== 0, "invalid flag should fail");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
