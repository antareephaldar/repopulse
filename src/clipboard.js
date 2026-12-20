/**
 * src/clipboard.js - Cross-platform, zero-dependency clipboard utility.
 *
 * Windows (win32):   Pipes UTF-8 text to PowerShell Set-Clipboard (preserves
 *                    Unicode/tree glyphs like ├── └──) with `clip` fallback.
 * macOS (darwin):    Pipes UTF-8 text to pbcopy.
 * Linux (linux):     Tries wl-copy, then xclip -selection clipboard, then
 *                    xsel --clipboard --input, falling back to writing
 *                    repopulse-output.md if no clipboard binary exists.
 *
 * Uses node:child_process spawnSync so there are no external dependencies.
 */

import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { platform } from "node:os";

const FALLBACK_FILE = "repopulse-output.md";

/**
 * Copies text to the system clipboard. Resolves when done (or falls back to
 * writing a file). Rejects only on unexpected internal errors.
 *
 * @param {string} text
 * @returns {Promise<void>}
 */
export async function copyToClipboard(text) {
  const os = platform();

  if (os === "win32") return copyWindows(text);
  if (os === "darwin") return copyDarwin(text);
  if (os === "linux") return copyLinux(text);

  // Unknown platform: fall back to file.
  return writeFallback(text);
}

/* ------------------------------------------------------------------ */
/* Windows                                                            */
/* ------------------------------------------------------------------ */

/**
 * Windows clipboard via PowerShell Set-Clipboard with UTF-8 handling,
 * falling back to the legacy `clip` executable.
 */
function copyWindows(text) {
  // Escape single quotes for PowerShell by doubling them.
  const escaped = text.replace(/'/g, "''");
  const psCommand = `$text = '${escaped}'; $text | Set-Clipboard`;

  const result = spawnSync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    psCommand,
  ]);

  if (!result.error && result.status === 0) return;

  // Fallback to `clip` (note: clip may mangle Unicode on older Windows, but
  // it's better than nothing).
  const clipResult = spawnSync("clip", [], { input: text });
  if (!clipResult.error && clipResult.status === 0) return;

  throw new Error("No working clipboard command found on Windows (PowerShell Set-Clipboard or clip).");
}

/* ------------------------------------------------------------------ */
/* macOS                                                              */
/* ------------------------------------------------------------------ */

/**
 * macOS clipboard via pbcopy.
 */
function copyDarwin(text) {
  const result = spawnSync("pbcopy", [], { input: text });
  if (!result.error && result.status === 0) return;
  throw new Error("pbcopy failed or is not available on macOS.");
}

/* ------------------------------------------------------------------ */
/* Linux                                                              */
/* ------------------------------------------------------------------ */

/**
 * Linux clipboard: wl-copy (Wayland) > xclip > xsel.
 */
function copyLinux(text) {
  const candidates = [
    { cmd: "wl-copy", args: [] },
    { cmd: "xclip", args: ["-selection", "clipboard"] },
    { cmd: "xsel", args: ["--clipboard", "--input"] },
  ];

  const lastErrors = [];
  for (const { cmd, args } of candidates) {
    try {
      const result = spawnSync(cmd, args, { input: text });
      if (!result.error && result.status === 0) return;
      lastErrors.push(`${cmd}: status ${result.status}`);
    } catch (err) {
      lastErrors.push(`${cmd}: not found`);
    }
  }

  // No clipboard binary available - fall back to writing a file.
  return writeFallback(
    new Error(`No clipboard binary available (${lastErrors.join(", ")}). Wrote output to ${FALLBACK_FILE} instead.`),
    text,
  );
}

/* ------------------------------------------------------------------ */
/* Fallback                                                           */
/* ------------------------------------------------------------------ */

/**
 * Writes text to a fallback file when the clipboard is unavailable.
 * Accepts either an error (to surface the reason) or nothing.
 */
async function writeFallback(maybeError, text) {
  let content = text;
  let err = null;
  if (maybeError instanceof Error) {
    err = maybeError;
  } else if (typeof maybeError === "string") {
    err = new Error(maybeError);
  } else {
    text = maybeError;
  }

  await writeFile(FALLBACK_FILE, content, "utf8");
  if (err) throw err;
}
