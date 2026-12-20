#!/usr/bin/env node
/**
 * repopulse - CLI entry point
 *
 * Parses command-line arguments, orchestrates the repository scan and bundle
 * generation, and handles output (clipboard / stdout / file) with graceful
 * error handling and clean exit codes.
 *
 * Zero external dependencies - only built-in Node.js modules.
 */

import { createRequire } from "node:module";
import { parseArgs } from "../src/cli.js";
import { run } from "../src/index.js";

const require = createRequire(import.meta.url);
const { version } = require("../package.json");

/**
 * Prints a usage error to stderr and exits with code 2 (command-line usage error).
 *
 * @param {string} message
 */
function usageError(message) {
  process.stderr.write(`repopulse: ${message}\nRun "repopulse --help" for usage.\n`);
  process.exit(2);
}

/**
 * Main entry point.
 */
async function main() {
  const args = process.argv.slice(2);

  // Handle --version / -v early (no other flags required).
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`repopulse v${version}\n`);
    process.exit(0);
  }

  // Handle --help / -h early.
  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    process.exit(0);
  }

  let config;
  try {
    config = parseArgs(args);
  } catch (err) {
    usageError(err.message);
  }

  try {
    const result = await run(config);

    // Decide where the output goes.
    if (config.stdout) {
      process.stdout.write(result.markdown);
      process.stdout.write("\n");
    }

    if (config.out) {
      await fsWriteFile(config.out, result.markdown);
      process.stderr.write(`📄 Bundle written to ${config.out}\n`);
    }

    if (!config.stdout && !config.out) {
      // Default behaviour: copy to clipboard, report to stderr.
      try {
        await copyToClipboard(result.markdown);
        process.stderr.write("📋 Copied to clipboard.\n");
      } catch (clipErr) {
        // Clipboard failure is non-fatal - fall back to stdout so the user
        // never loses their bundle.
        process.stderr.write(
          `⚠️  Clipboard unavailable (${clipErr.message}). Printing to stdout instead:\n\n`,
        );
        process.stdout.write(result.markdown);
        process.stdout.write("\n");
      }
    }

    if (result.redactedCount > 0) {
      process.stderr.write(
        `🔒 Redacted ${result.redactedCount} potential secret(s) from the bundle.\n`,
      );
    }

    process.exit(0);
  } catch (err) {
    process.stderr.write(`❌ ${err.message}\n`);
    process.exit(1);
  }
}

/** @type {import("node:fs").promises.FileHandle | undefined} */
let fsWriteFile;

/** @type {(text: string) => Promise<void>} */
let copyToClipboard;

// Dynamic imports are used here so clipboard / fs are only loaded when needed,
// keeping startup fast and allowing graceful degradation per platform.
async function loadDependencies() {
  const fs = await import("node:fs/promises");
  fsWriteFile = fs.writeFile.bind(fs);
  const { copyToClipboard: clipboard } = await import("../src/clipboard.js");
  copyToClipboard = clipboard;
}

loadDependencies()
  .then(() => main())
  .catch((err) => {
    process.stderr.write(`❌ ${err.message}\n`);
    process.exit(1);
  });

/**
 * Prints the crisp CLI help menu.
 */
function printHelp() {
  const help = `
repopulse - Build a token-budgeted, secret-redacted LLM onboarding prompt from any codebase.

Usage:
  repopulse [options] [directory]

Options:
  -b, --budget <tokens>   Target token budget (default: 8000, ~32,000 chars).
  -m, --mode <mode>       Prompt goal: onboard | arch | audit (default: onboard).
  -d, --depth <number>    Max folder depth for the directory tree (default: 4).
      --include <files>   Comma-separated extra files/dirs to force-include.
      --exclude <pat>     Comma-separated extra ignore patterns.
  -s, --stdout            Print bundle to stdout instead of clipboard.
  -o, --out <filepath>    Save bundle to a file (e.g. repopulse.md).
      --no-redact         Disable automatic secret redaction (warns in output).
  -v, --version           Print the version.
  -h, --help              Show this help menu.

Examples:
  repopulse                                    # onboard mode, copy to clipboard
  repopulse --mode arch --budget 12000         # architecture review, bigger budget
  repopulse -m audit --stdout                  # audit, print to terminal
  repopulse --include src/auth.js,docker-compose.yml
  repopulse --exclude "*.test.js,tmp" --out repopulse.md
  npx @antareephaldar/repopulse --mode audit    # run without installing

Learn more: https://github.com/antareep Haldar/repopulse
`.trimStart();

  process.stdout.write(`${help}\n`);
}
