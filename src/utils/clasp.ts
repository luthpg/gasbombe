import { spawn } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_CLASP_CONFIG, isWindows } from "../index";

export interface ClaspExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/**
 * Resolve local node_modules/@google/clasp binary walking upward from cwd.
 * Returns null if not installed locally.
 */
export function resolveClaspBin(cwd: string): string | null {
  let dir = path.resolve(cwd);
  while (true) {
    const pkgDir = path.join(dir, "node_modules", "@google", "clasp");
    const pkgPath = path.join(pkgDir, "package.json");
    if (fsSync.existsSync(pkgPath)) {
      const pkg = JSON.parse(fsSync.readFileSync(pkgPath, "utf-8")) as {
        bin?: string | Record<string, string>;
      };
      const binEntry = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.clasp;
      if (binEntry) {
        return path.resolve(pkgDir, binEntry);
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return null;
}

/**
 * Execute @google/clasp using local node_modules binary (without shell)
 * or falling back to `clasp` on PATH.
 */
export async function execClasp(
  args: string[],
  options: { cwd: string; capture?: boolean },
): Promise<ClaspExecResult> {
  const claspBin = resolveClaspBin(options.cwd);
  const command = claspBin ? process.execPath : "clasp";
  const finalArgs = claspBin ? [claspBin, ...args] : args;
  const useShell = !claspBin && isWindows();

  return new Promise((resolve, reject) => {
    const child = spawn(command, finalArgs, {
      cwd: options.cwd,
      stdio: options.capture ? ["inherit", "pipe", "pipe"] : "inherit",
      shell: useShell,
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
