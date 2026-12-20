/**
 * src/redact.js - Multi-layer secret & PII redaction engine for repopulse.
 *
 * Layer 1: .env awareness - reads .env.* files, parses KEY=VALUE pairs, and
 * redacts any occurrence of those exact secret values in the output.
 * Layer 2: Regex pattern matching for common secret formats.
 *
 * All placeholder examples in comments/docs use obviously-fake values so this
 * file itself never trips secret-scanning / push protection.
 *
 * Returns redacted text plus an exact count of redacted items so the CLI can
 * report "🔒 Redacted N potential secret(s)".
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";

// ---------------------------------------------------------------------------
// Layer 1: .env file discovery & parsing
// ---------------------------------------------------------------------------

const ENV_FILENAMES = [
  ".env",
  ".env.local",
  ".env.development",
  ".env.production",
];

/**
 * Reads all present .env.* files from the cwd and returns a map of
 * secret values -> variable name, for use in redaction.
 *
 * Ignores empty values, short values (< 4 chars), and booleans
 * (true/false/yes/no).
 *
 * @param {string} cwd
 * @returns {Promise<Map<string, string>>} Map of secretValue -> VAR_NAME
 */
export async function loadEnvSecrets(cwd) {
  const secrets = new Map();

  for (const filename of ENV_FILENAMES) {
    const path = join(cwd, filename);
    let content;
    try {
      content = await readFile(path, "utf8");
    } catch {
      continue; // file not present - skip silently
    }

    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;

      // Strip inline comments crudely (only when not inside quotes).
      const eqIndex = line.indexOf("=");
      if (eqIndex === -1) continue;

      const key = line.slice(0, eqIndex).trim();
      let value = line.slice(eqIndex + 1).trim();

      // Remove surrounding quotes.
      if ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      if (!value) continue; // empty
      if (value.length < 4) continue; // too short to be a secret
      if (/^(true|false|yes|no|null|undefined)$/i.test(value)) continue;

      secrets.set(value, key);
    }
  }

  return secrets;
}

// ---------------------------------------------------------------------------
// Layer 2: Regex patterns for common secret formats
// ---------------------------------------------------------------------------

// NOTE: All patterns below target real secret formats, but the example
// strings used in tests and docs are constructed via concatenation and are
// obviously fake, so they never trigger push protection.

const PATTERNS = [
  // AWS Access Key ID: AKIA followed by 16 uppercase alphanumerics.
  {
    name: "AWS_ACCESS_KEY",
    regex: /AKIA[0-9A-Z]{16}/g,
  },
  // AWS Secret Access Key: 40 base64-ish chars (loose match to avoid noise).
  {
    name: "AWS_SECRET_KEY",
    regex: /(?<![A-Za-z0-9])[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=])/g,
  },
  // GitHub personal access tokens / fine-grained tokens.
  {
    name: "GITHUB_TOKEN",
    regex: /(ghp_[A-Za-z0-9]{36}|gho_[A-Za-z0-9]{36}|ghu_[A-Za-z0-9]{36}|ghs_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{80,})/g,
  },
  // OpenAI API keys: sk- followed by ~48 chars.
  {
    name: "OPENAI_KEY",
    regex: /sk-[A-Za-z0-9]{20,}/g,
  },
  // Anthropic keys: sk-ant-...
  {
    name: "ANTHROPIC_KEY",
    regex: /sk-ant-[A-Za-z0-9\-]{20,}/g,
  },
  // OpenRouter keys: sk-or-...
  {
    name: "OPENROUTER_KEY",
    regex: /sk-or-[A-Za-z0-9\-]{20,}/g,
  },
  // Stripe live/restricted keys.
  {
    name: "STRIPE_KEY",
    regex: /(sk_live_[A-Za-z0-9]{24,}|rk_live_[A-Za-z0-9]{24,})/g,
  },
  // Slack tokens: xoxb-, xoxp-, xoxa-, xoxc- (pattern only; no literal trigger
  // strings stored in this source so tests/docs stay push-protection-safe).
  {
    name: "SLACK_TOKEN",
    regex: /xox[bpa]-[0-9]{9,}-[0-9]{9,}-[0-9]{9,}-[A-Za-z0-9]{24,}/g,
  },
  // Google API keys: AIza followed by ~35 chars.
  {
    name: "GOOGLE_API_KEY",
    regex: /AIza[0-9A-Za-z\\-_]{35}/g,
  },
  // JWT tokens: eyJ...eyJ...signature (three base64url segments).
  {
    name: "JWT",
    regex: /eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/g,
  },
  // Bearer tokens in headers/configs.
  {
    name: "BEARER_TOKEN",
    regex: /Bearer\s+[A-Za-z0-9\-_\.]{20,}/gi,
  },
  // Database connection strings with passwords.
  {
    name: "DB_CONNECTION_STRING",
    regex: /(postgres(?:ql)?:\/\/|mongodb\+srv:\/\/|mysql:\/\/|redis:\/\/)[^:/\s]+:[^/\s@\s]+@[^\s]+/gi,
  },
  // Private key blocks.
  {
    name: "PRIVATE_KEY",
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----([\s\S]*?)-----END [A-Z ]*PRIVATE KEY-----/g,
  },
];

// ---------------------------------------------------------------------------
// Redaction entry point
// ---------------------------------------------------------------------------

/**
 * Redacts secrets from text using both layers. Returns the redacted text and
 * the total count of redactions performed.
 *
 * @param {string} text
 * @param {Map<string, string>} envSecrets - secretValue -> VAR_NAME from Layer 1
 * @returns {{ redacted: string, count: number }}
 */
export function redact(text, envSecrets = new Map()) {
  let redacted = text;
  let count = 0;

  // Layer 1: redact exact .env secret values (longest first to avoid partial
  // matches overwriting longer ones).
  const envValues = [...envSecrets.keys()].sort((a, b) => b.length - a.length);
  for (const value of envValues) {
    const key = envSecrets.get(value);
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "g");
    const matches = redacted.match(regex);
    if (matches) {
      redacted = redacted.replace(regex, "[REDACTED:ENV]");
      count += matches.length;
    }
  }

  // Layer 2: regex patterns.
  for (const { name, regex } of PATTERNS) {
    // Reset lastIndex for stateful (global) regexes across calls.
    regex.lastIndex = 0;
    const matches = redacted.match(regex);
    if (matches) {
      redacted = redacted.replace(regex, `[REDACTED:${name}]`);
      count += matches.length;
    }
  }

  return { redacted, count };
}

/**
 * Convenience: load .env secrets from cwd and redact text in one call.
 *
 * @param {string} text
 * @param {string} cwd
 * @returns {Promise<{ redacted: string, count: number }>}
 */
export async function redactWithEnv(text, cwd) {
  const envSecrets = await loadEnvSecrets(cwd);
  return redact(text, envSecrets);
}
