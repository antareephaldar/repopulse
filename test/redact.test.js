/**
 * test/redact.test.js - Unit tests for src/redact.js
 *
 * Covers: .env value redaction (Layer 1) and regex pattern redaction (Layer 2)
 * for API keys, JWTs, DB connection strings, private keys, etc.
 *
 * IMPORTANT: All fake secrets are built via string concatenation so GitHub
 * Push Protection never flags this test file.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { redact, redactWithEnv, loadEnvSecrets } from "../src/redact.js";
import { join } from "node:path";
import { writeFile, rm } from "node:fs/promises";
import { createTempDir } from "./helpers.js";

// ---------------------------------------------------------------------------
// Helpers to build obviously-fake tokens via concatenation
// ---------------------------------------------------------------------------

const FAKE_GITHUB_PAT = "ghp_" + "a".repeat(36); // ghp_ + 36 chars
const FAKE_OPENAI_KEY = "sk-" + "b".repeat(48);
const FAKE_ANTHROPIC_KEY = "sk-ant-" + "c".repeat(30);
const FAKE_JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
  "eyJzdWIiOiIxMjM0NTY3ODkwIn0." +
  "fake_signature_12345";
const FAKE_DB_URL = "postgres://user:secretpass@db.example.com:5432/mydb";
const FAKE_MONGO_URL = "mongodb+srv://user:secretpass@cluster.example.net/mydb";
const FAKE_PRIVATE_KEY =
  "-----BEGIN PRIVATE KEY-----\n" +
  "MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCfake\n" +
  "-----END PRIVATE KEY-----";
const FAKE_AWS_ACCESS_KEY = "AKIA" + "D".repeat(16);
const FAKE_STRIPE_KEY = "sk_live_" + "E".repeat(24);

describe("redact - Layer 2 regex patterns", () => {
  it("redacts GitHub tokens", () => {
    const { redacted, count } = redact("const token = " + FAKE_GITHUB_PAT + ";");
    assert.ok(count > 0);
    assert.ok(!redacted.includes(FAKE_GITHUB_PAT));
    assert.ok(redacted.includes("[REDACTED:GITHUB_TOKEN]"));
  });

  it("redacts OpenAI keys", () => {
    const { redacted, count } = redact("key = " + FAKE_OPENAI_KEY);
    assert.ok(count > 0);
    assert.ok(!redacted.includes(FAKE_OPENAI_KEY));
  });

  it("redacts Anthropic keys", () => {
    const { redacted } = redact("ANTHROPIC_API_KEY=" + FAKE_ANTHROPIC_KEY);
    assert.ok(!redacted.includes(FAKE_ANTHROPIC_KEY));
    assert.ok(redacted.includes("[REDACTED:ANTHROPIC_KEY]"));
  });

  it("redacts JWTs", () => {
    const { redacted, count } = redact("auth: " + FAKE_JWT);
    assert.ok(count > 0);
    assert.ok(!redacted.includes(FAKE_JWT.split(".")[0]));
  });

  it("redacts database connection strings with passwords", () => {
    const { redacted, count } = redact("DB=" + FAKE_DB_URL);
    assert.ok(count > 0);
    assert.ok(!redacted.includes("secretpass"));
    assert.ok(redacted.includes("[REDACTED:DB_CONNECTION_STRING]"));
  });

  it("redacts MongoDB+srv connection strings", () => {
    const { redacted } = redact(FAKE_MONGO_URL);
    assert.ok(!redacted.includes("secretpass"));
  });

  it("redacts private key blocks", () => {
    const { redacted, count } = redact("key:\n" + FAKE_PRIVATE_KEY);
    assert.ok(count > 0);
    assert.ok(!redacted.includes("MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCfake"));
    assert.ok(redacted.includes("[REDACTED:PRIVATE_KEY]"));
  });

  it("redacts AWS access keys", () => {
    const { redacted } = redact("AKIA_ID = " + FAKE_AWS_ACCESS_KEY);
    assert.ok(!redacted.includes(FAKE_AWS_ACCESS_KEY));
  });

  it("redacts Stripe live keys", () => {
    const { redacted } = redact(FAKE_STRIPE_KEY);
    assert.ok(!redacted.includes(FAKE_STRIPE_KEY));
  });

  it("leaves normal text untouched", () => {
    const { redacted, count } = redact("const x = 1 + 2; // nothing secret");
    assert.strictEqual(count, 0);
    assert.strictEqual(redacted, "const x = 1 + 2; // nothing secret");
  });

  it("counts multiple redactions accurately", () => {
    const text =
      "github=" +
      FAKE_GITHUB_PAT +
      " openai=" +
      FAKE_OPENAI_KEY +
      " jwt=" +
      FAKE_JWT;
    const { redacted, count } = redact(text);
    assert.strictEqual(count, 3);
    assert.ok(!redacted.includes(FAKE_GITHUB_PAT));
    assert.ok(!redacted.includes(FAKE_OPENAI_KEY));
    assert.ok(!redacted.includes(FAKE_JWT.split(".")[0]));
  });
});

// ---------------------------------------------------------------------------
// Layer 1: .env awareness
// ---------------------------------------------------------------------------

describe("redact - Layer 1 .env awareness", () => {
  it("redacts .env values found anywhere in the output", async () => {
    const dir = await createTempDir();
    try {
      await writeFile(
        join(dir, ".env"),
        "API_KEY=supersecret123\nDB_PASSWORD=hunter2\nSHORT=ab\nEMPTY=\nBOOL=true\n",
      );

      const envSecrets = await loadEnvSecrets(dir);
      assert.ok(envSecrets.has("supersecret123"));
      assert.ok(envSecrets.has("hunter2"));
      assert.ok(!envSecrets.has("ab")); // too short
      assert.ok(!envSecrets.has("")); // empty ignored
      assert.ok(!envSecrets.has("true")); // boolean ignored

      const { redacted, count } = redact(
        "fetch('https://api.example.com', { headers: { Authorization: 'Bearer supersecret123' } });",
        envSecrets,
      );
      assert.ok(count > 0);
      assert.ok(!redacted.includes("supersecret123"));
      assert.ok(redacted.includes("[REDACTED:ENV]"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("loadEnvSecrets parses quoted values", async () => {
    const dir = await createTempDir();
    try {
      await writeFile(
        join(dir, ".env.production"),
        'STRIPE_KEY="sk_live_fakequotedvalue12345678"\n',
      );
      const secrets = await loadEnvSecrets(dir);
      assert.ok(secrets.has("sk_live_fakequotedvalue12345678"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("redactWithEnv loads .env from cwd and redacts", async () => {
    const dir = await createTempDir();
    try {
      await writeFile(join(dir, ".env"), "SESSION_TOKEN=session_" + "x".repeat(40) + "\n");
      const originalCwd = process.cwd();
      process.chdir(dir);
      try {
        const { redacted, count } = await redactWithEnv(
          "token: session_" + "x".repeat(40),
          dir,
        );
        assert.ok(count > 0);
        assert.ok(!redacted.includes("session_" + "x".repeat(40)));
      } finally {
        process.chdir(originalCwd);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
