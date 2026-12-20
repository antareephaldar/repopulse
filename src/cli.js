/**
 * src/cli.js - Zero-dependency CLI argument parser for repopulse.
 *
 * Supports the full flag surface defined in the project spec. Returns a
 * normalized configuration object. All parsing is done with plain JavaScript
 * on process.argv - no external argument-parsing libraries.
 */

const DEFAULT_BUDGET = 8000;
const DEFAULT_DEPTH = 4;
const DEFAULT_MODE = "onboard";

const VALID_MODES = new Set(["onboard", "arch", "audit"]);

/**
 * Parses CLI arguments into a normalized config object.
 *
 * @param {string[]} args - Raw argv (process.argv.slice(2)).
 * @returns {{
 *   budget: number,
 *   mode: "onboard" | "arch" | "audit",
 *   depth: number,
 *   include: string[],
 *   exclude: string[],
 *   stdout: boolean,
 *   out: string | null,
 *   redact: boolean,
 *   directory: string,
 *   help: boolean,
 *   version: boolean
 * }}
 * @throws {Error} when a flag is malformed or has an invalid value.
 */
export function parseArgs(args) {
  const config = {
    budget: DEFAULT_BUDGET,
    mode: DEFAULT_MODE,
    depth: DEFAULT_DEPTH,
    include: [],
    exclude: [],
    stdout: false,
    out: null,
    redact: true,
    directory: ".",
    help: false,
    version: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    // --- Boolean / short-circuit flags ---
    if (arg === "--help" || arg === "-h") {
      config.help = true;
      continue;
    }
    if (arg === "--version" || arg === "-v") {
      config.version = true;
      continue;
    }
    if (arg === "--stdout" || arg === "-s") {
      config.stdout = true;
      continue;
    }
    if (arg === "--no-redact") {
      config.redact = false;
      continue;
    }

    // --- Flags that consume a value ---
    const value = takeValue(args, i, arg);
    if (value !== undefined) {
      i++; // consume the value
      applyFlag(config, arg, value);
      continue;
    }

    // --- Positional argument: target directory ---
    if (!arg.startsWith("-")) {
      config.directory = arg;
      continue;
    }

    throw new Error(`Unknown flag: ${arg}`);
  }

  // Validate mode.
  if (!VALID_MODES.has(config.mode)) {
    throw new Error(
      `Invalid --mode "${config.mode}". Must be one of: ${[...VALID_MODES].join(
        ", ",
      )}`,
    );
  }

  // Validate budget (positive integer).
  if (!Number.isInteger(config.budget) || config.budget <= 0) {
    throw new Error(`--budget must be a positive integer, got: ${config.budget}`);
  }

  // Validate depth (positive integer).
  if (!Number.isInteger(config.depth) || config.depth <= 0) {
    throw new Error(`--depth must be a positive integer, got: ${config.depth}`);
  }

  return config;
}

/**
 * If `arg` is a flag that takes a value, returns the value (from `=value` or
 * the next argv element) and marks it consumed. Returns undefined for flags
 * that don't take values or for unrecognized args.
 *
 * @param {string[]} args
 * @param {number} i
 * @param {string} arg
 * @returns {string | undefined}
 */
function takeValue(args, i, arg) {
  const longWithValue = arg.match(/^(--budget|--mode|--depth|--include|--exclude|--out)=(.+)$/);
  if (longWithValue) {
    return longWithValue[2];
  }

  const shortFlags = new Map([
    ["-b", "budget"],
    ["-m", "mode"],
    ["-d", "depth"],
    ["-o", "out"],
  ]);

  const longFlags = new Map([
    ["--budget", "budget"],
    ["--mode", "mode"],
    ["--depth", "depth"],
    ["--include", "include"],
    ["--exclude", "exclude"],
    ["--out", "out"],
  ]);

  const key = shortFlags.get(arg) || longFlags.get(arg);
  if (!key) return undefined;

  // Support --flag=value style handled above; otherwise take next element.
  const next = args[i + 1];
  if (next === undefined) {
    throw new Error(`Missing value for flag: ${arg}`);
  }
  // Allow negative numbers as values (e.g. --budget -5) even though they look
  // like flags.
  if (next.startsWith("-") && !/^-\d+$/.test(next)) {
    throw new Error(`Missing value for flag: ${arg}`);
  }
  return next;
}

/**
 * Applies a single parsed flag/value to the config.
 *
 * @param {object} config
 * @param {string} arg
 * @param {string} value
 */
function applyFlag(config, arg, value) {
  switch (arg) {
    case "--budget":
    case "-b": {
      const n = Number(value);
      if (!Number.isFinite(n) || !Number.isInteger(n)) {
        throw new Error(`--budget must be an integer, got: ${value}`);
      }
      config.budget = n;
      break;
    }
    case "--mode":
    case "-m":
      config.mode = value;
      break;
    case "--depth":
    case "-d": {
      const n = Number(value);
      if (!Number.isFinite(n) || !Number.isInteger(n)) {
        throw new Error(`--depth must be an integer, got: ${value}`);
      }
      config.depth = n;
      break;
    }
    case "--include":
      config.include = value.split(",").map((s) => s.trim()).filter(Boolean);
      break;
    case "--exclude":
      config.exclude = value.split(",").map((s) => s.trim()).filter(Boolean);
      break;
    case "--out":
    case "-o":
      config.out = value;
      break;
    default:
      // Should not reach here - takeValue only returns values for known flags.
      break;
  }
}

/**
 * Splits a comma-separated env-style string into a trimmed, non-empty array.
 * Exported for use in tests.
 *
 * @param {string | undefined} raw
 * @returns {string[]}
 */
export function splitList(raw) {
  if (!raw) return [];
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

export { DEFAULT_BUDGET, DEFAULT_DEPTH, DEFAULT_MODE, VALID_MODES };
