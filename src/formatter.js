/**
 * src/formatter.js - Builds a crisp, LLM-optimized Markdown bundle.
 *
 * Structures the output with:
 *   1. Title + mode-specific goal
 *   2. Repository overview table (language breakdown, file count, tokens vs budget)
 *   3. Git metadata summary
 *   4. ASCII directory tree (depth-limited, with file counts & sizes)
 *   5. Tier 1 manifests & core configs
 *   6. Prioritized core source files (with language-tagged fenced blocks)
 *   7. Mode-specific closing prompt (onboard / arch / audit)
 */

import { estimateTokens } from "./scanner.js";

const LANGUAGE_BY_EXT = new Map([
  [".js", "javascript"],
  [".mjs", "javascript"],
  [".cjs", "javascript"],
  [".ts", "typescript"],
  [".tsx", "tsx"],
  [".jsx", "jsx"],
  [".py", "python"],
  [".json", "json"],
  [".toml", "toml"],
  [".yml", "yaml"],
  [".yaml", "yaml"],
  [".md", "markdown"],
  [".mdx", "mdx"],
  [".html", "html"],
  [".css", "css"],
  [".scss", "scss"],
  [".sql", "sql"],
  [".sh", "shell"],
  [".bash", "shell"],
  [".rb", "ruby"],
  [".go", "go"],
  [".rs", "rust"],
  [".java", "java"],
  [".kt", "kotlin"],
  [".swift", "swift"],
  [".php", "php"],
  [".c", "c"],
  [".cpp", "cpp"],
  [".cs", "csharp"],
  [".dart", "dart"],
  [".vue", "vue"],
  [".dockerfile", "dockerfile"],
  [".env", "env"],
  [".gitignore", "gitignore"],
]);

/**
 * Detects the language for fenced code blocks from a file name.
 *
 * @param {string} fileName
 * @returns {string}
 */
function languageFor(fileName) {
  const lower = fileName.toLowerCase();
  if (lower === "dockerfile" || lower.startsWith("dockerfile.")) return "dockerfile";
  if (lower === "makefile") return "makefile";

  const ext = /\.[^.]+$/.exec(lower)?.[0] || "";
  return LANGUAGE_BY_EXT.get(ext) || "text";
}

/**
 * Groups selected files by broad language for the overview table.
 *
 * @param {import("./scanner.js").SelectedFile[]} selected
 * @returns {Map<string, number>} language -> file count
 */
function languageBreakdown(selected) {
  const counts = new Map();
  for (const { file } of selected) {
    const lang = languageFor(file.name);
    counts.set(lang, (counts.get(lang) || 0) + 1);
  }
  return counts;
}

/**
 * Builds the complete Markdown bundle.
 *
 * @param {object} params
 * @param {string} params.root - Absolute repo root.
 * @param {string} params.mode - onboard | arch | audit
 * @param {number} params.budget - Token budget.
 * @param {string[]} params.treeLines - Rendered ASCII tree lines.
 * @param {import("./scanner.js").SelectedFile[]} params.selected - Prioritized files.
 * @param {number} params.budgetUsed - Tokens used by selected files.
 * @param {number} params.totalEstimated - Total estimated tokens in repo.
 * @param {object} params.gitMeta - Git metadata (may have isGitRepo false).
 * @param {number} params.redactedCount - Number of redactions performed.
 * @param {boolean} params.redactDisabled - Whether redaction was disabled.
 * @returns {string} The full Markdown bundle.
 */
export function buildBundle(params) {
  const {
    root,
    mode,
    budget,
    treeLines,
    selected,
    budgetUsed,
    totalEstimated,
    gitMeta,
    redactedCount,
    redactDisabled,
  } = params;

  const fileCount = selected.length;
  const langBreakdown = languageBreakdown(selected);
  const langRows = [...langBreakdown.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([lang, count]) => `| ${lang} | ${count} |`)
    .join("\n") || "| - | - |";

  const rootName = /\/?([^/\\]+)\/?$/.exec(root)?.[1] || root;

  const sections = [];

  // --- 1. Header + mode goal ---
  sections.push(renderHeader(rootName, mode, redactDisabled, redactedCount));

  // --- 2. Repository overview ---
  sections.push(renderOverview(budget, budgetUsed, totalEstimated, fileCount, langRows));

  // --- 3. Git metadata ---
  sections.push(renderGitMeta(gitMeta));

  // --- 4. Directory tree ---
  sections.push(renderTreeSection(treeLines));

  // --- 5. Prioritized files ---
  sections.push(renderFilesSection(selected));

  // --- 6. Mode-specific closing prompt ---
  sections.push(renderClosingPrompt(mode, rootName));

  return sections.join("\n\n").trimEnd() + "\n";
}

/* ------------------------------------------------------------------ */
/* Section renderers                                                  */
/* ------------------------------------------------------------------ */

function renderHeader(rootName, mode, redactDisabled, redactedCount) {
  const goals = {
    onboard: "Explain how this codebase works, its key flows, and where a new contributor should start editing.",
    arch: "Analyze the system architecture, module boundaries, dependencies, and scalability bottlenecks.",
    audit: "Identify technical debt, missing tests, and security or configuration risks.",
  };

  const redactNote = redactDisabled
    ? "\n> ⚠️  **Secret redaction was disabled** (`--no-redact`). Output may contain sensitive values.\n"
    : `\n> 🔒 ${redactedCount} potential secret(s) were automatically redacted from this bundle.\n`;

  return `# repopulse bundle: ${rootName}

**Mode:** ${mode}
**Goal:** ${goals[mode]}

${redactNote}
> Generated by [repopulse](https://github.com/antareep Haldar/repopulse) - a zero-dependency CLI that extracts the 10% of architectural files that explain 90% of a project, sized to fit free-tier LLM context windows.`;
}

function renderOverview(budget, budgetUsed, totalEstimated, fileCount, langRows) {
  const pct = totalEstimated > 0 ? Math.round((budgetUsed / totalEstimated) * 100) : 0;

  return `## Repository Overview

| Metric | Value |
|---|---|
| Target token budget | ${budget.toLocaleString()} tokens |
| Tokens used (selected files) | ${budgetUsed.toLocaleString()} tokens |
| Repo-wide estimated tokens | ${totalEstimated.toLocaleString()} tokens |
| Coverage of repo | ${pct}% |
| Files included | ${fileCount} |

### Language breakdown (included files)

${langRows}`;
}

function renderGitMeta(gitMeta) {
  if (!gitMeta.isGitRepo) {
    return `## Git Metadata

Not a git repository (or git is unavailable).`;
  }

  const lines = [
    `## Git Metadata`,
    `| Field | Value |`,
    `|---|---|`,
    `| Branch | ${gitMeta.branch || "-"} |`,
    `| Total commits | ${gitMeta.commitCount ?? "-"} |`,
    `| Top contributor | ${gitMeta.topContributor || "-"} |`,
  ];

  if (gitMeta.recentCommits.length > 0) {
    lines.push("", "### Recent commits", "");
    for (const commit of gitMeta.recentCommits) {
      lines.push(`- ${commit}`);
    }
  }

  return lines.join("\n");
}

function renderTreeSection(treeLines) {
  const treeBlock = treeLines.length > 0 ? treeLines.join("\n") : "(empty)";
  return `## Directory Tree

\`\`\`
${treeBlock}
\`\`\``;
}

function renderFilesSection(selected) {
  if (selected.length === 0) {
    return `## Prioritized Core Files

No files fit within the token budget.`;
  }

  const lines = ["## Prioritized Core Files", ""];
  for (const { file, content, tokens } of selected) {
    const lang = languageFor(file.name);
    const displayPath = file.relPath.replace(/\//g, "/");
    lines.push(`### ${displayPath}`);
    lines.push(`*${tokens.toLocaleString()} estimated tokens · ${file.size.toLocaleString()} bytes*`);
    lines.push("");
    lines.push("```" + lang);
    lines.push(content);
    lines.push("```");
    lines.push("");
  }
  return lines.join("\n");
}

function renderClosingPrompt(mode, rootName) {
  const prompts = {
    onboard: `You are a senior staff engineer helping a new contributor onboard onto the **${rootName}** codebase.

Using the directory tree, git metadata, manifests, and prioritized source files above:

1. Summarize what this project does and who it's for (2-3 sentences).
2. Draw the high-level data/request flow through the system (entry point → routers/controllers → services → data layer).
3. List the 5-7 most important files a new contributor should read first, with a one-line reason for each.
4. Point to where to start editing for: adding a new route/endpoint, adding a model/schema, and adding a test.
5. Highlight any obvious onboarding risks: missing README, no tests, unclear configuration, or hardcoded secrets.

Be concrete and reference specific files and paths from the bundle above.`,
    arch: `You are a solutions architect reviewing **${rootName}**.

Using the directory tree, git metadata, manifests, and source files above:

1. Describe the system architecture (layers, modules, boundaries, communication style).
2. Identify the module boundaries and any tight coupling or circular dependencies you can spot.
3. Comment on scalability: where would this bottleneck under load (sync I/O, N+1 queries, large monolithic files, no caching)?
4. Assess configuration management: are env vars, secrets, and feature flags handled safely?
5. Recommend 3-5 concrete refactorings or architectural improvements, each referencing specific files.

Reference specific paths from the bundle above.`,
    audit: `You are a security engineer performing a codebase audit of **${rootName}**.

Using the directory tree, git metadata, manifests, and source files above (note: secrets were redacted, so look for patterns not values):

1. List potential security risks: hardcoded credentials, missing authz, injection-prone patterns, unsafe deserialization, exposed endpoints.
2. Identify technical debt: large files (>250 lines truncated above), missing tests, outdated dependencies, deprecated APIs.
3. Check configuration risks: missing .env.example, debug mode left on, verbose error handling, CORS or CSP misconfigurations.
4. Prioritize findings by severity (Critical / High / Medium / Low) with the file path and a one-line remediation for each.

Reference specific paths from the bundle above.`,
  };

  return `## ${mode.charAt(0).toUpperCase() + mode.slice(1)} Prompt

\`\`\`markdown
${prompts[mode]}
\`\`\``;
}
