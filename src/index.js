/**
 * src/index.js - Main orchestrator for repopulse.
 *
 * Coordinates repository scanning, smart file ranking, manifest & entry-point
 * extraction, secret redaction, token-budgeted Markdown formatting, and
 * clipboard/stdout/file output.
 */

import { scan, readFileContent, selectFiles, renderTree, estimateTokens } from "./scanner.js";
import { collectGitMeta } from "./git-meta.js";
import { redactWithEnv, redact } from "./redact.js";
import { buildBundle } from "./formatter.js";
import { copyToClipboard } from "./clipboard.js";
import { join, relative, basename } from "node:path";

/**
 * Runs the full repopulse pipeline.
 *
 * @param {object} config - Parsed CLI config from src/cli.js.
 * @param {string} config.directory - Target directory (default ".").
 * @param {number} config.budget - Target token budget.
 * @param {string} config.mode - onboard | arch | audit.
 * @param {number} config.depth - Max directory-tree depth.
 * @param {string[]} config.include - Force-include paths.
 * @param {string[]} config.exclude - Extra ignore patterns.
 * @param {boolean} config.redact - Whether to redact secrets.
 * @param {string} [config.out] - Output file path (optional).
 * @param {boolean} [config.stdout] - Whether to also print to stdout.
 * @returns {Promise<{ markdown: string, redactedCount: number }>}
 */
export async function run(config) {
  const root = resolveRoot(config.directory);

  // --- 1. Scan the repository ---------------------------------------------
  const { files, tree, ignores } = await scan(root, {
    depth: config.depth,
    extraExclude: config.exclude,
    include: config.include,
  });

  // --- 2. Collect git metadata --------------------------------------------
  const gitMeta = collectGitMeta(root);

  // --- 3. Read .env secrets for Layer-1 redaction -------------------------
  let envSecrets = new Map();
  if (config.redact) {
    try {
      envSecrets = await loadEnvSecretsSafe(root);
    } catch {
      // Ignore errors - redaction degrades gracefully.
    }
  }

  // --- 4. Select & read prioritized files within the token budget ---------
  const budgetTokens = config.budget;
  const readContent = (absPath) => readFileContent(absPath, 250);

  const { selected, budgetUsed, totalEstimated } = await selectFiles(
    files,
    budgetTokens,
    { root, readContent },
  );

  // --- 5. Render the ASCII directory tree ---------------------------------
  const treeLines = [];
  renderTree(tree, "", true, config.depth, treeLines);

  // --- 6. Redact secrets from all collected text --------------------------
  // We redact each file's content and the tree separately so counts add up.
  let redactedCount = 0;

  const redactedSelected = [];
  for (const item of selected) {
    let content = item.content;
    if (config.redact) {
      const { redacted, count } = redact(content, envSecrets);
      content = redacted;
      redactedCount += count;
    }
    redactedSelected.push({ ...item, content });
  }

  // Redact the tree text too (it may reference env-named paths, harmless but
  // consistent to scan).
  const treeText = treeLines.join("\n");
  let treeRedacted = treeText;
  if (config.redact) {
    const { redacted, count } = redact(treeText, envSecrets);
    treeRedacted = redacted;
    redactedCount += count;
  }

  const treeLinesRedacted = treeRedacted.split(/\r?\n/);

  // --- 7. Build the Markdown bundle ---------------------------------------
  const markdown = buildBundle({
    root,
    mode: config.mode,
    budget: budgetTokens,
    treeLines: treeLinesRedacted,
    selected: redactedSelected,
    budgetUsed,
    totalEstimated,
    gitMeta,
    redactedCount,
    redactDisabled: !config.redact,
  });

  return { markdown, redactedCount };
}

/**
 * Resolves the target directory to an absolute path, defaulting to cwd.
 *
 * @param {string} directory
 * @returns {string}
 */
function resolveRoot(directory) {
  if (!directory || directory === ".") return process.cwd();
  return directory;
}

/**
 * Safely loads .env secrets, swallowing errors so redaction degrades.
 *
 * @param {string} root
 * @returns {Promise<Map<string, string>>}
 */
async function loadEnvSecretsSafe(root) {
  // redact.loadEnvSecrets reads from cwd; .env files live at repo root.
  const { loadEnvSecrets } = await import("./redact.js");
  return loadEnvSecrets(root);
}
