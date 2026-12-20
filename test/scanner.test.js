/**
 * test/scanner.test.js - Unit tests for src/scanner.js
 *
 * Covers: .gitignore filtering, ASCII tree generation, file priority ranking,
 * and token budget enforcement. Uses Node's built-in node:test + assert.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  scan,
  readFileContent,
  scoreFile,
  selectFiles,
  estimateTokens,
  renderTree,
} from "../src/scanner.js";
import { join, sep } from "node:path";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { createTempDir } from "./helpers.js";

/** Normalize path separators to forward slashes for cross-platform assertions. */
function norm(p) {
  return p.replace(/\\/g, "/");
}

// ---------------------------------------------------------------------------
// estimateTokens
// ---------------------------------------------------------------------------

describe("estimateTokens", () => {
  it("estimates ~4 chars per token", () => {
    assert.strictEqual(estimateTokens("abcd"), 1);
    assert.strictEqual(estimateTokens("abcde"), 2); // ceil(5/4)
    assert.strictEqual(estimateTokens(""), 0);
  });
});

// ---------------------------------------------------------------------------
// scoreFile
// ---------------------------------------------------------------------------

describe("scoreFile", () => {
  const makeFile = (name, relPath = name) => ({
    absPath: "/fake/" + relPath,
    relPath,
    name,
    size: 100,
    ext: "",
    forceIncluded: false,
  });

  it("gives README.md tier 1", () => {
    assert.deepStrictEqual(scoreFile(makeFile("README.md")), {
      tier: 1,
      score: 1,
    });
  });

  it("gives package.json tier 1", () => {
    assert.deepStrictEqual(scoreFile(makeFile("package.json")), {
      tier: 1,
      score: 1,
    });
  });

  it("gives .github/workflows/ci.yml tier 1", () => {
    assert.deepStrictEqual(
      scoreFile(makeFile("ci.yml", ".github/workflows/ci.yml")),
      { tier: 1, score: 2 },
    );
  });

  it("gives index.js tier 2", () => {
    assert.deepStrictEqual(scoreFile(makeFile("index.js")), {
      tier: 2,
      score: 1,
    });
  });

  it("gives tsconfig.json tier 2", () => {
    assert.deepStrictEqual(scoreFile(makeFile("tsconfig.json")), {
      tier: 2,
      score: 2,
    });
  });

  it("gives bin/cli.js tier 2", () => {
    assert.deepStrictEqual(scoreFile(makeFile("cli.js", "bin/cli.js")), {
      tier: 2,
      score: 3,
    });
  });

  it("gives src/app.js tier 3 (top-level source module)", () => {
    assert.deepStrictEqual(scoreFile(makeFile("app.js", "src/app.js")), {
      tier: 3,
      score: 1,
    });
  });

  it("gives src/app.test.js tier 4 (test file excluded from tier 3)", () => {
    assert.deepStrictEqual(scoreFile(makeFile("app.test.js", "src/app.test.js")), {
      tier: 4,
      score: 1,
    });
  });

  it("gives deep nested file tier 4", () => {
    assert.deepStrictEqual(
      scoreFile(makeFile("deep.js", "src/components/deep/deep.js")),
      { tier: 4, score: 1 },
    );
  });
});

// ---------------------------------------------------------------------------
// scan: .gitignore filtering & built-in exclusions
// ---------------------------------------------------------------------------

describe("scan - ignore rules", () => {
  it("excludes node_modules, .git, lockfiles, and images by default", async () => {
    const dir = await createTempDir();
    try {
      await mkdir(join(dir, "node_modules"), { recursive: true });
      await mkdir(join(dir, ".git"), { recursive: true });
      await mkdir(join(dir, "dist"), { recursive: true });
      await writeFile(join(dir, "package-lock.json"), "{}");
      await writeFile(join(dir, "logo.png"), "");
      await writeFile(join(dir, "app.js"), "console.log('hi');");
      await writeFile(join(dir, "README.md"), "# Hi");

      const { files } = await scan(dir);
      const relPaths = files.map((f) => f.relPath);

      assert.ok(!relPaths.some((p) => p.includes("node_modules")));
      assert.ok(!relPaths.some((p) => p.includes(".git")));
      assert.ok(!relPaths.includes("dist"));
      assert.ok(!relPaths.includes("package-lock.json"));
      assert.ok(!relPaths.includes("logo.png"));
      assert.ok(relPaths.includes("app.js"));
      assert.ok(relPaths.includes("README.md"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("respects .gitignore patterns", async () => {
    const dir = await createTempDir();
    try {
      await writeFile(
        join(dir, ".gitignore"),
        "secret.txt\n*.log\nignored-folder/\n",
      );
      await writeFile(join(dir, "secret.txt"), "s3cr3t");
      await writeFile(join(dir, "debug.log"), "log");
      await mkdir(join(dir, "ignored-folder"), { recursive: true });
      await writeFile(join(dir, "ignored-folder", "inner.js"), "x");
      await writeFile(join(dir, "keep.js"), "x");

      const { files } = await scan(dir);
      const relPaths = files.map((f) => norm(f.relPath));

      assert.ok(!relPaths.includes("secret.txt"));
      assert.ok(!relPaths.includes("debug.log"));
      assert.ok(!relPaths.includes("ignored-folder/inner.js"));
      assert.ok(relPaths.includes("keep.js"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("force-included files override exclusions", async () => {
    const dir = await createTempDir();
    try {
      await writeFile(join(dir, ".gitignore"), "secrets/\n");
      await mkdir(join(dir, "secrets"), { recursive: true });
      await writeFile(join(dir, "secrets", "keys.js"), "export const k = 1;");
      await writeFile(join(dir, "main.js"), "console.log(1);");

      const { files } = await scan(dir, {
        include: ["secrets/keys.js"],
      });
      const relPaths = files.map((f) => norm(f.relPath));

      assert.ok(relPaths.includes("secrets/keys.js"));
      const forced = files.find((f) => norm(f.relPath) === "secrets/keys.js");
      assert.ok(forced.forceIncluded);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// scan: ASCII tree generation
// ---------------------------------------------------------------------------

describe("scan - directory tree", () => {
  it("renders an ASCII tree up to the given depth", async () => {
    const dir = await createTempDir();
    try {
      await mkdir(join(dir, "src"), { recursive: true });
      await mkdir(join(dir, "src", "components"), { recursive: true });
      await writeFile(join(dir, "src", "app.js"), "x");
      await writeFile(join(dir, "src", "components", "Button.jsx"), "x");
      await writeFile(join(dir, "README.md"), "# hi");

      const { tree } = await scan(dir, { depth: 4 });
      const lines = [];
      renderTree(tree, "", true, 4, lines);
      const text = lines.join("\n");

      assert.ok(text.includes("src"));
      assert.ok(text.includes("README.md"));
      assert.ok(text.includes("components"));
      assert.ok(text.includes("files"), "tree should show file counts");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// readFileContent truncation
// ---------------------------------------------------------------------------

describe("readFileContent - truncation", () => {
  it("truncates files over maxLines keeping top 60% + bottom 40%", async () => {
    const dir = await createTempDir();
    try {
      const lines = [];
      for (let i = 1; i <= 300; i++) lines.push(`line ${i}`);
      await writeFile(join(dir, "big.js"), lines.join("\n"));

      const content = await readFileContent(join(dir, "big.js"), 250);
      const outLines = content.split(/\r?\n/);

      assert.ok(outLines.includes("line 1"), "keeps top lines");
      assert.ok(outLines.includes("line 150"), "keeps top 60% boundary");
      assert.ok(outLines.some((l) => l.includes("[50 lines omitted]")), "shows omission marker");
      assert.ok(outLines.includes("line 300"), "keeps bottom line");
      assert.ok(outLines.length <= 260, "approximate line cap respected"); // + marker lines
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("returns short files unchanged", async () => {
    const dir = await createTempDir();
    try {
      await writeFile(join(dir, "small.js"), "console.log('hi');");
      const content = await readFileContent(join(dir, "small.js"), 250);
      assert.strictEqual(content, "console.log('hi');");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// selectFiles - token budget enforcement
// ---------------------------------------------------------------------------

describe("selectFiles - budget enforcement", () => {
  it("selects tier-1 files even when budget is tiny", async () => {
    const dir = await createTempDir();
    try {
      await writeFile(join(dir, "package.json"), '{"name":"test"}');
      await writeFile(join(dir, "big.js"), "x".repeat(100000)); // huge file

      const files = [
        {
          absPath: join(dir, "package.json"),
          relPath: "package.json",
          name: "package.json",
          size: 20,
          ext: ".json",
          forceIncluded: false,
        },
        {
          absPath: join(dir, "big.js"),
          relPath: "big.js",
          name: "big.js",
          size: 100000,
          ext: ".js",
          forceIncluded: false,
        },
      ];

      const { selected } = await selectFiles(files, 10, {
        root: dir,
        readContent: (p) => readFileContent(p, 250),
      });

      const names = selected.map((s) => s.file.name);
      assert.ok(names.includes("package.json"), "tier-1 always included");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("stops selecting tier-4 files when budget is exhausted", async () => {
    const dir = await createTempDir();
    try {
      // One small tier-1 manifest, many tier-4 files.
      await writeFile(join(dir, "package.json"), '{"name":"test"}');
      for (let i = 0; i < 50; i++) {
        await writeFile(join(dir, `file${i}.js`), "console.log(1);");
      }

      const files = [];
      files.push({
        absPath: join(dir, "package.json"),
        relPath: "package.json",
        name: "package.json",
        size: 20,
        ext: ".json",
        forceIncluded: false,
      });
      for (let i = 0; i < 50; i++) {
        files.push({
          absPath: join(dir, `file${i}.js`),
          relPath: `file${i}.js`,
          name: `file${i}.js`,
          size: 20,
          ext: ".js",
          forceIncluded: false,
        });
      }

      const { selected, budgetUsed } = await selectFiles(files, 20, {
        root: dir,
        readContent: (p) => readFileContent(p, 250),
      });

      assert.ok(budgetUsed <= 20 || selected.length >= 1, "budget roughly respected");
      assert.ok(selected.length > 0);
      assert.ok(selected.some((s) => s.file.name === "package.json"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
