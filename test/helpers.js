/**
 * test/helpers.js - Shared test helpers.
 *
 * Provides createTempDir() which creates a unique temporary directory under
 * the OS temp folder and returns its absolute path. Callers are responsible
 * for cleaning up (rm(dir, { recursive: true, force: true })).
 */

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let counter = 0;

/**
 * Creates a unique temporary directory.
 *
 * @returns {Promise<string>} Absolute path to the new temp directory.
 */
export async function createTempDir() {
  counter += 1;
  return mkdtemp(join(tmpdir(), `repopulse-test-${process.pid}-${counter}-`));
}
