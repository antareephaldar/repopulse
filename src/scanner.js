/**
 * src/scanner.js - Smart codebase crawler & file ranker for repopulse.
 *
 * Walks a directory using only node:fs and node:path, respects .gitignore plus
 * built-in exclusions, builds an ASCII directory tree, and ranks files by
 * structural importance so the highest-signal content fits within a token
 * budget.
 */

import { readdir, stat, readFile } from "node:fs/promises";
import { join, basename, extname, relative, sep, dirname } from "node:path";

// ---------------------------------------------------------------------------
// Built-in exclusions (always ignored unless explicitly force-included).
// ---------------------------------------------------------------------------

const DEFAULT_DIR_EXCLUDES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "coverage",
  "__pycache__",
  "vendor",
  ".venv",
  "target",
]);

const DEFAULT_FILE_EXCLUDES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "Cargo.lock",
  "poetry.lock",
  "go.sum",
  ".DS_Store",
  "Thumbs.db",
]);

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".bmp",
  ".svg",
  ".ico",
  ".webp",
  ".tiff",
]);

const FONT_EXTENSIONS = new Set([".woff", ".woff2", ".ttf", ".eot", ".otf"]);
const BINARY_EXTENSIONS = new Set([
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".o",
  ".a",
  ".class",
  ".jar",
  ".zip",
  ".tar",
  ".gz",
  ".rar",
  ".7z",
  ".pdf",
  ".wasm",
]);

// ---------------------------------------------------------------------------
// Token estimation
// ---------------------------------------------------------------------------

/**
 * Rough token estimate: ~4 characters per token (common LLM approximation).
 */
export function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}

// ---------------------------------------------------------------------------
// .gitignore parsing
// ---------------------------------------------------------------------------

/**
 * Parses a .gitignore file into a list of minimatch-style patterns.
 * Supports comments (#), blank lines, negation (!), and directory suffix (/).
 *
 * @param {string} content
 * @returns {string[]}
 */
function parseGitignore(content) {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

/**
 * Converts a .gitignore pattern into a test function for a relative path.
 * Handles:
 *   - trailing /  -> directory-only match
 *   - leading /   -> anchor to repo root
 *   - no slash    -> match at any depth (basename or full path segment)
 *   - leading !   -> negation (handled by caller as separate lists)
 *   - * / ? wildcards via simple glob-to-regex
 *
 * @param {string} pattern
 * @returns {(relPath: string, isDirectory: boolean) => boolean}
 */
function makeIgnoreMatcher(pattern) {
  let negated = false;
  let pat = pattern;
  if (pat.startsWith("!")) {
    negated = true;
    pat = pat.slice(1);
  }

  let anchored = false;
  if (pat.startsWith("/")) {
    anchored = true;
    pat = pat.slice(1);
  }

  const directoryOnly = pat.endsWith("/");
  if (directoryOnly) pat = pat.slice(0, -1);

  const regex = globToRegex(pat);

  return (relPath, isDirectory) => {
    if (directoryOnly && !isDirectory) return false;

    const testPath = anchored
      ? relPath
      : relPath.split(sep).slice(-1)[0]; // basename match for unanchored

    // For unanchored patterns, also test each path segment (e.g. "node_modules"
    // matches a node_modules folder at any depth).
    const segments = relPath.split(sep);
    const segmentMatches = segments.some((seg) => regex.test(seg));

    const fullMatch = regex.test(relPath);
    const basenameMatch = regex.test(basename(relPath));

    const matched = segmentMatches || fullMatch || basenameMatch;
    return negated ? !matched : matched;
  };
}

/**
 * Converts a simple glob pattern (with * and ?) to a RegExp. Does not support
 * ** (doublestar) - .gitignore patterns are typically simple enough.
 *
 * @param {string} pat
 * @returns {RegExp}
 */
function globToRegex(pat) {
  let regex = "";
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i];
    if (ch === "*") regex += ".*";
    else if (ch === "?") regex += "[^/]";
    else if (".+^${}()|[]\\".includes(ch)) regex += "\\" + ch;
    else regex += ch;
  }
  return new RegExp(`^${regex}$`);
}

// ---------------------------------------------------------------------------
// Directory walking
// ---------------------------------------------------------------------------

/**
 * Collects all files under `root`, applying ignore rules. Returns file entries
 * with relative paths, sizes, and directory flags, plus a nested tree structure
 * for ASCII rendering.
 *
 * @param {string} root - Absolute root directory.
 * @param {object} options
 * @param {number} options.depth - Max depth for tree rendering.
 * @param {string[]} options.extraExclude - Extra ignore patterns.
 * @param {string[]} options.include - Force-include paths.
 * @param {import("node:fs").Stats | null} [parentStat]
 * @returns {Promise<{files: FileEntry[], tree: TreeNode, ignores: IgnoreRule[]}>}
 */
export async function scan(root, options = {}) {
  const depth = options.depth || 4;
  const extraExclude = options.extraExclude || [];
  const include = options.include || [];

  const gitignorePath = join(root, ".gitignore");
  let gitignorePatterns = [];
  try {
    const content = await readFile(gitignorePath, "utf8");
    gitignorePatterns = parseGitignore(content);
  } catch {
    // No .gitignore present - that's fine.
  }

  const ignoreMatchers = gitignorePatterns.map(makeIgnoreMatcher);
  const extraMatchers = extraExclude.map(makeIgnoreMatcher);

  /** @type {Map<string, FileEntry>} */
  const filesMap = new Map();
  /** @type {TreeNode} */
  const tree = { name: basename(root) || root, children: [] };

  await walkDir(root, root, 0, {
    depth,
    ignoreMatchers,
    extraMatchers,
    include,
    filesMap,
    tree,
  });

  const files = [...filesMap.values()].sort((a, b) =>
    a.relPath.localeCompare(b.relPath),
  );

  // Aggregate directory sizes/file counts bottom-up for the rendered tree.
  aggregateTree(tree);

  return { files, tree, ignores: [...ignoreMatchers, ...extraMatchers] };
}

/**
 * Recursive directory walker.
 *
 * @param {string} absDir
 * @param {string} root
 * @param {number} currentDepth
 * @param {object} ctx
 */
async function walkDir(absDir, root, currentDepth, ctx) {
  let entries;
  try {
    entries = await readdir(absDir, { withFileTypes: true });
  } catch {
    return; // permission denied etc.
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const absPath = join(absDir, entry.name);
    const relPath = relative(root, absPath);
    const isDirectory = entry.isDirectory();

    // Force-include check (overrides ALL exclusion rules, including .gitignore).
    // Resolve each include against root so relative include paths work.
    const forceIncluded = ctx.include.some((inc) => {
      const incAbs = join(root, inc);
      const incRel = relative(root, incAbs);
      return relPath === incRel || relPath.startsWith(incRel + sep);
    });

    // For directories: recurse even if ignored, when a force-included file
    // lives somewhere beneath this directory.
    const dirContainsForceInclude = isDirectory && ctx.include.some((inc) => {
      const incAbs = join(root, inc);
      const incRel = relative(root, incAbs);
      return incRel.startsWith(relPath + sep);
    });

    if (!forceIncluded && !dirContainsForceInclude) {
      // Apply ignore rules.
      if (isIgnored(relPath, isDirectory, ctx)) continue;

      // Default exclusions.
      if (isDirectory && DEFAULT_DIR_EXCLUDES.has(entry.name)) continue;
      if (!isDirectory) {
        if (DEFAULT_FILE_EXCLUDES.has(entry.name)) continue;
        const ext = extname(entry.name).toLowerCase();
        if (
          IMAGE_EXTENSIONS.has(ext) ||
          FONT_EXTENSIONS.has(ext) ||
          BINARY_EXTENSIONS.has(ext)
        ) {
          continue;
        }
      }
    }

    if (isDirectory) {
      // Only recurse if within depth limit for tree rendering.
      if (currentDepth < ctx.depth) {
        const node = {
          name: entry.name,
          children: [],
          fileCount: 0,
          totalSize: 0,
        };
        ctx.tree.children.push(node);
        await walkDir(absPath, root, currentDepth + 1, {
          ...ctx,
          tree: node,
        });
      }
      continue;
    }

    // File entry.
    let stats;
    try {
      stats = await stat(absPath);
    } catch {
      continue;
    }

    const fileEntry = {
      absPath,
      relPath,
      name: entry.name,
      size: stats.size,
      ext: extname(entry.name).toLowerCase(),
      forceIncluded,
    };
    ctx.filesMap.set(relPath, fileEntry);

    // Add the file as a leaf child of the current directory node.
    ctx.tree.children.push({
      name: entry.name,
      children: null, // null marks a file leaf
      totalSize: stats.size,
    });
    ctx.tree.fileCount = (ctx.tree.fileCount || 0) + 1;
    ctx.tree.totalSize = (ctx.tree.totalSize || 0) + stats.size;
  }
}

/**
 * Tests whether a path is ignored by any matcher.
 *
 * @param {string} relPath
 * @param {boolean} isDirectory
 * @param {object} ctx
 * @returns {boolean}
 */
function isIgnored(relPath, isDirectory, ctx) {
  for (const m of ctx.ignoreMatchers) {
    if (m(relPath, isDirectory)) return true;
  }
  for (const m of ctx.extraMatchers) {
    if (m(relPath, isDirectory)) return true;
  }
  return false;
}

/**
 * Adds a file's size to the matching leaf node in the tree so directories show
 * file counts and total sizes.
 *
 * @param {TreeNode} node
 * @param {string} relPath
 * @param {number} size
 */
/**
 * Aggregates fileCount and totalSize bottom-up so every directory node
 * reflects the total files and bytes in its subtree.
 *
 * @param {TreeNode} node
 * @returns {{fileCount: number, totalSize: number}}
 */
function aggregateTree(node) {
  if (node.children === null) {
    // File leaf.
    return { fileCount: 1, totalSize: node.totalSize || 0 };
  }

  let fileCount = 0;
  let totalSize = 0;
  for (const child of node.children) {
    const agg = aggregateTree(child);
    fileCount += agg.fileCount;
    totalSize += agg.totalSize;
  }
  node.fileCount = fileCount;
  node.totalSize = totalSize;
  return { fileCount, totalSize };
}

// ---------------------------------------------------------------------------
// File content reading with truncation
// ---------------------------------------------------------------------------

/**
 * Reads a file's text content. Large files are truncated cleanly: keeps the
 * top 60% and bottom 40% of the line budget (250 lines max) so one giant file
 * never starves the token budget.
 *
 * @param {string} absPath
 * @param {number} maxLines
 * @returns {Promise<string>}
 */
export async function readFileContent(absPath, maxLines = 250) {
  let text;
  try {
    text = await readFile(absPath, "utf8");
  } catch {
    return "// [Unable to read file]";
  }

  const lines = text.split(/\r?\n/);
  if (lines.length <= maxLines) return text;

  const keepTop = Math.floor(maxLines * 0.6); // 150
  const keepBottom = maxLines - keepTop; // 100
  const dropped = lines.length - maxLines;

  const top = lines.slice(0, keepTop).join("\n");
  const bottom = lines.slice(-keepBottom).join("\n");
  return `${top}\n\n... [${dropped} lines omitted] ...\n\n${bottom}`;
}

// ---------------------------------------------------------------------------
// Priority scoring & selection
// ---------------------------------------------------------------------------

// Tier 1 manifest / config filenames (always included when present).
const TIER1_FILENAMES = new Set([
  "readme.md",
  "package.json",
  "pyproject.toml",
  "cargo.toml",
  "go.mod",
  "composer.json",
  "dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
]);

// Tier 1 directory patterns (github workflows).
const TIER1_DIR_PATTERNS = [".github/workflows/"];

// Tier 2 entry-point / core config hints.
const TIER2_PREFIXES = ["index.", "main.", "app.", "server.", "cli."];
const TIER2_DIRS = new Set(["bin/", "routes/"]);
const TIER2_FILENAMES = new Set([
  "tsconfig.json",
  "vite.config.js",
  "vite.config.ts",
  "next.config.js",
  "next.config.ts",
  "schema.prisma",
  "schema.graphql",
]);

/**
 * Assigns a priority tier (1 = highest) and a sort score to each file.
 * Lower tier = more important. Within a tier, lower score = more important.
 *
 * @param {FileEntry} file
 * @returns {{tier: number, score: number}}
 */
export function scoreFile(file) {
  const lower = file.name.toLowerCase();
  const rel = file.relPath;

  // Tier 1: always-include manifests & CI/container configs.
  if (TIER1_FILENAMES.has(lower)) return { tier: 1, score: 1 };
  if (TIER1_DIR_PATTERNS.some((p) => rel.toLowerCase().includes(p)))
    return { tier: 1, score: 2 };

  const relParts = rel.split(/[\\/]/);

  // Tier 3: top-level source modules in src/ or lib/. Checked before Tier 2
  // entry-point prefixes so that src/app.js is treated as a source module
  // (tier 3), not an entry point (tier 2).
  const isTopLevelSource =
    (relParts[0] === "src" || relParts[0] === "lib") && relParts.length === 2;
  const isTest =
    relParts.some((p) => p === "test" || p === "tests" || p === "__tests__") ||
    /(\.test\.|\.spec\.)/i.test(lower);

  if (isTopLevelSource && !isTest) return { tier: 3, score: 1 };

  // Test files are never prioritized: they fall to tier 4 unless force-included.
  if (isTest) return { tier: 4, score: 1 };

  // Tier 2: entry points & core configs.
  // Directory matches (bin/, routes/) are checked before filename prefixes so
  // that bin/cli.js scores as a bin/ file rather than matching the cli.*
  // prefix.
  if (
    [...TIER2_DIRS].some(
      (d) => rel.startsWith(d) || rel.includes(`/${d}`) || rel === d.slice(0, -1),
    )
  )
    return { tier: 2, score: 3 };
  if (TIER2_PREFIXES.some((p) => lower.startsWith(p))) return { tier: 2, score: 1 };
  if (TIER2_FILENAMES.has(lower)) return { tier: 2, score: 2 };

  // Everything else - lowest priority, included only if budget allows.
  return { tier: 4, score: 1 };
}

/**
 * Selects the highest-priority files that fit within the token budget.
 *
 * @param {FileEntry[]} files
 * @param {number} budgetTokens
 * @param {object} rootStats - { root, readFileContent fn }
 * @returns {Promise<{ selected: SelectedFile[], budgetUsed: number, totalEstimated: number }>}
 */
export async function selectFiles(files, budgetTokens, { root, readContent }) {
  const scored = files.map((f) => ({
    file: f,
    ...scoreFile(f),
  }));

  // Sort: tier asc, then score asc, then path asc for stability.
  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.score !== b.score) return a.score - b.score;
    return a.file.relPath.localeCompare(b.file.relPath);
  });

  const selected = [];
  let budgetUsed = 0;
  let totalEstimated = 0;

  for (const { file, tier, score } of scored) {
    totalEstimated += estimateTokens(file.size + ""); // rough; refined below
    let content;
    try {
      content = await readContent(file.absPath);
    } catch {
      continue;
    }

    const contentTokens = estimateTokens(content);
    totalEstimated += contentTokens;

    // Always include Tier 1 regardless of budget (they're small manifests).
    // Tier 2+ must fit in remaining budget.
    const fits = tier === 1 || budgetUsed + contentTokens <= budgetTokens;

    if (fits) {
      selected.push({ file, content, tier, score, tokens: contentTokens });
      budgetUsed += contentTokens;
    }
  }

  selected.sort((a, b) => a.file.relPath.localeCompare(b.file.relPath));
  return { selected, budgetUsed, totalEstimated };
}

// ---------------------------------------------------------------------------
// ASCII directory tree rendering
// ---------------------------------------------------------------------------

/**
 * @typedef {object} TreeNode
 * @property {string} name
 * @property {TreeNode[]} children
 * @property {number} [fileCount]
 * @property {number} [totalSize]
 */

/**
 * @typedef {object} FileEntry
 * @property {string} absPath
 * @property {string} relPath
 * @property {string} name
 * @property {number} size
 * @property {string} ext
 * @property {boolean} forceIncluded
 */

/**
 * @typedef {object} SelectedFile
 * @property {FileEntry} file
 * @property {string} content
 * @property {number} tier
 * @property {number} score
 * @property {number} tokens
 */

/**
 * Renders the tree to ASCII using box-drawing characters.
 *
 * @param {TreeNode} node
 * @param {string} prefix
 * @param {boolean} isLast
 * @param {number} remainingDepth
 * @param {string[]} lines
 */
export function renderTree(node, prefix = "", isLast = true, remainingDepth = 4, lines = []) {
  const connector = isLast ? "└── " : "├── ";
  let display = node.name;

  if (node.children === null) {
    // File leaf - show its size.
    lines.push(`${prefix}${connector}${display} (${formatSize(node.totalSize || 0)})`);
    return lines;
  }

  if (node.children && node.children.length > 0 && remainingDepth > 0) {
    // Directory: show file count + size.
    display += ` (${node.fileCount || 0} files, ${formatSize(node.totalSize || 0)})`;
    lines.push(`${prefix}${connector}${display}`);

    const sorted = [...node.children].sort((a, b) => {
      const aDir = Array.isArray(a.children);
      const bDir = Array.isArray(b.children);
      if (aDir && !bDir) return -1;
      if (!aDir && bDir) return 1;
      return a.name.localeCompare(b.name);
    });

    sorted.forEach((child, idx) => {
      const last = idx === sorted.length - 1;
      const extension = isLast ? "    " : "│   ";
      renderTree(
        child,
        prefix + extension,
        last,
        remainingDepth - 1,
        lines,
      );
    });
  } else if (node.children && node.children.length === 0) {
    // File (leaf) - show size.
    lines.push(`${prefix}${connector}${display} (${formatSize(node.totalSize || 0)})`);
  } else {
    // Leaf without aggregated size (plain file entry).
    lines.push(`${prefix}${connector}${display}`);
  }

  return lines;
}

/**
 * Formats bytes into a human-readable string.
 *
 * @param {number} bytes
 * @returns {string}
 */
function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}
