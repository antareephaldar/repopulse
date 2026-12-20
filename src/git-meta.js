/**
 * src/git-meta.js - Lightweight Git metadata collector for repopulse.
 *
 * Uses node:child_process (spawnSync) to gather git information. Gracefully
 * skips everything if git is unavailable or the folder isn't a git repo, so
 * repopulse works on non-git directories too.
 */

import { spawnSync } from "node:child_process";

/**
 * Runs a git command safely. Returns trimmed stdout or null on failure.
 *
 * @param {string[]} args
 * @returns {string | null}
 */
function git(args) {
  try {
    const result = spawnSync("git", args, { encoding: "utf8" });
    if (result.error || result.status !== 0) return null;
    const out = (result.stdout || "").trim();
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

/**
 * Collects git metadata for the repository root.
 *
 * @param {string} root - Absolute repository root.
 * @returns {{
 *   isGitRepo: boolean,
 *   branch: string | null,
 *   commitCount: number | null,
 *   recentCommits: string[],
 *   topContributor: string | null
 * }}
 */
export function collectGitMeta(root) {
  const isGitRepo = git(["rev-parse", "--is-inside-work-tree", "-C", root]) === "true";
  if (!isGitRepo) {
    return {
      isGitRepo: false,
      branch: null,
      commitCount: null,
      recentCommits: [],
      topContributor: null,
    };
  }

  const branch = git(["branch", "--show-current", "-C", root]);
  const countRaw = git(["rev-list", "--count", "HEAD", "-C", root]);
  const commitCount = countRaw ? Number(countRaw) : null;

  const recentRaw = git(["log", "-5", "--oneline", "-C", root]);
  const recentCommits = recentRaw ? recentRaw.split(/\r?\n/) : [];

  // Top contributor by commit count.
  const contributorsRaw = git([
    "log",
    "-C",
    root,
    "--format=%an",
    "|",
    "sort",
    "|",
    "uniq",
    "-c",
    "|",
    "sort",
    "-rn",
    "|",
    "head",
    "-1",
  ]);
  // Note: spawnSync doesn't run a shell, so pipes won't work. Do it in JS instead.
  const topContributor = computeTopContributor(root);

  return {
    isGitRepo: true,
    branch,
    commitCount,
    recentCommits,
    topContributor,
  };
}

/**
 * Computes the top contributor by counting commits per author using plain
 * git log output (no shell pipes).
 *
 * @param {string} root
 * @returns {string | null}
 */
function computeTopContributor(root) {
  const raw = git(["log", "-C", root, "--format=%an"]);
  if (!raw) return null;

  const counts = {};
  for (const line of raw.split(/\r?\n/)) {
    const name = line.trim();
    if (!name) continue;
    counts[name] = (counts[name] || 0) + 1;
  }

  let topName = null;
  let topCount = 0;
  for (const [name, count] of Object.entries(counts)) {
    if (count > topCount) {
      topCount = count;
      topName = name;
    }
  }
  return topName ? `${topName} (${topCount} commit${topCount > 1 ? "s" : ""})` : null;
}
