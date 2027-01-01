import { spawn } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_CLASP_CONFIG, isWindows } from "./runtime";

export interface ClaspExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function resolveClaspBinInDir(dir: string): string | null {
  const pkgDir = path.join(dir, "node_modules", "@google", "clasp");
  const pkgPath = path.join(pkgDir, "package.json");
  if (!fsSync.existsSync(pkgPath)) {
    return null;
  }
  const pkg = JSON.parse(fsSync.readFileSync(pkgPath, "utf-8")) as {
    bin?: string | Record<string, string>;
  };
  const binEntry = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.clasp;
  return binEntry ? path.resolve(pkgDir, binEntry) : null;
}

/**
 * Resolve local node_modules/@google/clasp binary walking upward from cwd.
 * Returns null if not installed locally.
 */
export function resolveClaspBin(cwd: string): string | null {
  let dir = path.resolve(cwd);
  while (true) {
    const resolved = resolveClaspBinInDir(dir);
    if (resolved) {
      return resolved;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return null;
}

function resolveCmdShimJsTarget(cmdFilePath: string): string | null {
  let content: string;
  try {
    content = fsSync.readFileSync(cmdFilePath, "utf-8");
  } catch {
    return null;
  }
  const cmdDir = path.dirname(cmdFilePath);
  for (const line of content.split(/\r?\n/)) {
    let cursor = 0;
    while (cursor < line.length) {
      const openQuote = line.indexOf('"', cursor);
      if (openQuote === -1) {
        break;
      }
      const closeQuote = line.indexOf('"', openQuote + 1);
      if (closeQuote === -1) {
        break;
      }
      const token = line.slice(openQuote + 1, closeQuote);
      cursor = closeQuote + 1;
      const lower = token.toLowerCase();
      if (
        !(
          lower.endsWith(".js") ||
          lower.endsWith(".mjs") ||
          lower.endsWith(".cjs")
        )
      ) {
        continue;
      }
      let relative: string | null = null;
      if (lower.startsWith("%dp0%\\") || lower.startsWith("%dp0%/")) {
        relative = token.slice(6);
      } else if (lower.startsWith("%~dp0\\") || lower.startsWith("%~dp0/")) {
        relative = token.slice(6);
      } else if (lower.startsWith("%~dp0")) {
        relative = token.slice(5);
      }
      if (relative) {
        const candidate = path.resolve(
          cmdDir,
          ...relative.split(/[\\/]+/).filter(Boolean),
        );
        if (fsSync.existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }
  return null;
}

/**
 * Resolve the clasp command & prefix args without ever requiring `shell: true`.
 * On Windows PATH fallback, resolves clasp.exe or unwraps clasp.cmd to its Node.js entry point
 * so arguments containing spaces (e.g. `-d "release 1"`) are never split by cmd.exe.
 */
export function resolveClaspCommand(
  cwd: string,
  options: { isWin?: boolean; pathEnv?: string | undefined } = {},
): { command: string; prefixArgs: string[] } {
  const localBin = resolveClaspBin(cwd);
  if (localBin) {
    return { command: process.execPath, prefixArgs: [localBin] };
  }

  const win = options.isWin ?? isWindows();
  if (!win) {
    return { command: "clasp", prefixArgs: [] };
  }

  const delimiter = win ? ";" : path.delimiter;
  const pathEnv = options.pathEnv ?? process.env.PATH ?? "";
  for (const rawDir of pathEnv.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"|"$/g, "");
    if (!dir) {
      continue;
    }
    const exeCandidate = path.join(dir, "clasp.exe");
    if (fsSync.existsSync(exeCandidate)) {
      return { command: exeCandidate, prefixArgs: [] };
    }
    const cmdCandidate = path.join(dir, "clasp.cmd");
    if (fsSync.existsSync(cmdCandidate)) {
      const siblingBin = resolveClaspBinInDir(dir);
      if (siblingBin) {
        return { command: process.execPath, prefixArgs: [siblingBin] };
      }
      const shimTarget = resolveCmdShimJsTarget(cmdCandidate);
      if (shimTarget) {
        return { command: process.execPath, prefixArgs: [shimTarget] };
      }
      throw new Error(
        `Found ${cmdCandidate} on PATH, but could not resolve its Node.js entry point without invoking a shell. Install @google/clasp as a local devDependency.`,
      );
    }
  }

  return { command: "clasp", prefixArgs: [] };
}

/**
 * Execute @google/clasp using local node_modules binary (or resolved PATH executable)
 * strictly without `shell: true`.
 */
export async function execClasp(
  args: string[],
  options: { cwd: string; capture?: boolean },
): Promise<ClaspExecResult> {
  const { command, prefixArgs } = resolveClaspCommand(options.cwd);
  const finalArgs = [...prefixArgs, ...args];

  return new Promise((resolve, reject) => {
    const child = spawn(command, finalArgs, {
      cwd: options.cwd,
      stdio: options.capture ? ["inherit", "pipe", "pipe"] : "inherit",
      shell: false,
    });

    let stdout = "";
    let stderr = "";

    if (options.capture) {
      child.stdout?.on("data", (chunk: Buffer | string) => {
        const text = chunk.toString();
        stdout += text;
        process.stdout.write(text);
      });
      child.stderr?.on("data", (chunk: Buffer | string) => {
        const text = chunk.toString();
        stderr += text;
        process.stderr.write(text);
      });
    }

    child.on("error", (err) => {
      reject(err);
    });

    child.on("close", (code) => {
      resolve({
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        exitCode: typeof code === "number" ? code : 1,
      });
    });
  });
}

/**
 * Parse the deployment ID from `clasp create-deployment` stdout.
 * Example output:
 *   Created version 1.
 *   - AKfycbx_1234567890 @1.
 */
export function parseDeploymentId(output: string): string | null {
  const lineMatch = output.match(/^-\s+([A-Za-z0-9_-]+)\s+@/m);
  if (lineMatch?.[1]) {
    return lineMatch[1];
  }
  const akfyMatch = output.match(/\b(AKfycb[A-Za-z0-9_-]+)\b/);
  if (akfyMatch?.[1]) {
    return akfyMatch[1];
  }
  return null;
}

export function isPlaceholderScriptId(scriptId: unknown): boolean {
  if (typeof scriptId !== "string") {
    return true;
  }
  const trimmed = scriptId.trim();
  return trimmed === "" || trimmed.includes("{{");
}

export async function readClaspJson(
  filePath: string,
): Promise<Record<string, unknown> | null> {
  try {
    const content = await fs.readFile(filePath, "utf-8");
    return JSON.parse(content) as Record<string, unknown>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

export async function writeClaspJson(
  filePath: string,
  scriptId: string,
): Promise<void> {
  const existing = await readClaspJson(filePath);
  const nextJson = existing
    ? { ...existing, scriptId }
    : { ...DEFAULT_CLASP_CONFIG, scriptId };
  await fs.writeFile(
    filePath,
    `${JSON.stringify(nextJson, null, 2)}\n`,
    "utf-8",
  );
}
