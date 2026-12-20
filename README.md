# repopulse

> Extract your codebase's architecture, directory tree, and key entry points into a **token-budgeted, secret-redacted LLM onboarding prompt** in one command.

[![Node version](https://img.shields.io/badge/node-%3E%3D18.0.0-green?logo=node.js)](https://nodejs.org/)
[![Zero dependencies](https://img.shields.io/badge/dependencies-zero-brightgreen)](https://github.com/antareephaldar/repopulse)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/antareephaldar/repopulse/actions/workflows/ci.yml/badge.svg)](https://github.com/antareephaldar/repopulse/actions)

---

## The Problem

Dumping an entire repository into an LLM blows past free-tier context limits in seconds. A medium codebase can easily be 200k+ tokens — 6× the free limit — and most of it is noise: lockfiles, minified assets, generated code, tests, and `node_modules`. You pay for context you don't use, and the signal gets buried.

## The Cure

**repopulse** extracts the ~10% of architectural files that explain 90% of a project:

*   **Smart crawling** — respects `.gitignore` and skips `node_modules`, lockfiles, images, binaries, and build output by default.
*   **Priority scoring** — ranks files by structural importance (manifests & CI → entry points & core config → top-level source modules).
*   **Token budgeting** — fits the bundle inside your target budget (default 8000 tokens ≈ 32k characters, comfortable for Claude, ChatGPT, and Gemini free tiers).
*   **Clean truncation** — oversized files are trimmed to top 60% + bottom 40% so one giant file never starves the budget.
*   **Secret redaction** — a 2-layer sanitizer (.env awareness + regex patterns) scrubs API keys, tokens, JWTs, DB connection strings, and private keys before the bundle leaves your machine.
*   **Zero dependencies** — only built-in Node.js modules. Runs on Windows, macOS, and Linux.

## Quick Start

Run without installing (via npx):

```bash
npx @antareephaldar/repopulse
```

Or install globally:

```bash
npm i -g @antareephaldar/repopulse
repopulse
```

Common invocations:

```bash
# Default: onboard mode, copy bundle to clipboard
repopulse

# Architecture review with a larger budget
repopulse --mode arch --budget 12000

# Security audit, print to terminal instead of clipboard
repopulse -m audit --stdout

# Save to a file
repopulse --out repopulse.md

# Force-include extra files, ignore test noise
repopulse --include src/auth.js,docker-compose.yml --exclude "*.test.js,__tests__"
```

## CLI Options

| Flag | Short | Default | Description |
|------|-------|---------|-------------|
| `--budget <tokens>` | `-b` | `8000` | Target token budget (~4 chars/token). |
| `--mode <mode>` | `-m` | `onboard` | Prompt goal: `onboard`, `arch`, or `audit`. |
| `--depth <number>` | `-d` | `4` | Max folder depth for the ASCII directory tree. |
| `--include <files>` | | none | Comma-separated extra files/dirs to force-include. |
| `--exclude <patterns>` | | none | Comma-separated extra ignore patterns. |
| `--stdout` | `-s` | false | Print the bundle to stdout instead of clipboard. |
| `--out <filepath>` | `-o` | none | Save the bundle to a file (e.g. `repopulse.md`). |
| `--no-redact` | | false | Disable secret redaction (warns in output). |
| `--version` | `-v` | — | Print the version. |
| `--help` | `-h` | — | Show the help menu. |

Positional argument: the target directory (defaults to `.`).

### Modes

*   **onboard** (default) — "Explain how this codebase works, key flows, and where to start editing." Best for new contributors.
*   **arch** — "Analyze system architecture, module boundaries, and scalability bottlenecks." Best for design reviews.
*   **audit** — "Identify tech debt, missing tests, and security/config risks." Best for security engineering.

## Security & Secret Redaction

repopulse redacts secrets **before** the bundle hits your clipboard or LLM, using two layers:

### Layer 1 — `.env` awareness

Reads `.env`, `.env.local`, `.env.development`, and `.env.production` from the repo root. Parses every `KEY=VALUE` pair (skipping empty values, values under 4 characters, and booleans like `true`/`false`), then redacts any occurrence of those exact secret values anywhere in the output — including values that only appear in source code.

### Layer 2 — Regex pattern matching

Detects and redacts:

*   AWS Access Keys (`AKIA...`) and Secret Keys
*   GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `github_pat_`)
*   OpenAI (`sk-...`), Anthropic (`sk-ant-...`), and OpenRouter (`sk-or-...`) keys
*   Stripe live keys (`sk_live_...`, `rk_live_...`)
*   Slack tokens (`xoxb-...`, `xoxp-...`, `xoxa-...`, `xoxc-...`)
*   Google API keys (`AIza...`)
*   JWTs (`eyJ....`)
*   Bearer tokens in headers
*   Database connection strings with passwords (`postgres://user:pass@`, `mongodb+srv://user:pass@`, `mysql://`, `redis://`)
*   Private key blocks (`-----BEGIN ... PRIVATE KEY-----`)

Every redaction is replaced with `[REDACTED:<TYPE>]` and the CLI reports `🔒 Redacted N potential secret(s)`. Use `--no-redact` to disable (not recommended for shared codebases).

> **Note:** All examples above use obviously fake placeholder values so this README and the test suite never trip GitHub Push Protection or secret scanners.

## Cross-Platform Clipboard

*   **Windows** — PowerShell `Set-Clipboard` (with `clip` fallback), preserving Unicode tree glyphs (`├──`, `└──`).
*   **macOS** — `pbcopy`.
*   **Linux** — `wl-copy` → `xclip` → `xsel`, falling back to writing `repopulse-output.md` if no clipboard binary is installed.

## Part of the Zero-Dependency AI CLI Suite

repopulse is part of a small suite of zero-dependency Node.js CLI tools for AI-powered development:

*   **[errpack](https://github.com/antareephaldar/errpack)** — Capture and package runtime errors with stack traces, environment, and reproduction steps for LLM-assisted debugging.
*   **[prpack](https://github.com/antareephaldar/prpack)** — Generate PR summaries, changelogs, and review checklists from git history and diffs.

## License

MIT License — Copyright (c) 2026 Antareep Haldar. See [LICENSE](LICENSE).
