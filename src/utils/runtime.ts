import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { consola } from "consola";

const WINDOWS_CMD_SHIM_COMMANDS: ReadonlySet<string> = new Set([
  "npm",
  "npx",
  "pnpm",
  "yarn",
]);

/**
 * Check if current OS is Windows
 */
export function isWindows(): boolean {
  return process.platform === "win32";
}

/**
 * Check if a command requires `shell: true` on Windows (.cmd shim wrappers).
 */
export function needsWindowsShell(command: string): boolean {
  return isWindows() && WINDOWS_CMD_SHIM_COMMANDS.has(command.toLowerCase());
}

/**
 * Validate projectName: must be ".", a folder name, or a nested relative path without ".." or absolute paths.
 */
export function isValidProjectName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed === "") {
    return false;
  }
  if (trimmed === "." || trimmed === "./" || trimmed === ".\\") {
    return true;
  }
  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    /^[a-zA-Z]:/.test(trimmed)
  ) {
    return false;
  }

  let normalized = trimmed.replaceAll("\\", "/");
  if (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  if (normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  if (normalized === "") {
    return false;
  }

  const validSegmentRegex = /^[a-zA-Z0-9_-]+$/;
  return normalized
    .split("/")
    .every(
      (segment) =>
        segment !== "" &&
        segment !== "." &&
        segment !== ".." &&
        validSegmentRegex.test(segment),
    );
}

/**
 * Execute child process command
 */
export async function runCommand(
  command: string,
  args: string[],
  cwd: string,
  capture = false,
): Promise<string> {
  const parts = command.split(" ");
  const actualCommand = parts[0] as string;
  const actualArgs = [...parts.slice(1), ...args];

  return new Promise((resolve, reject) => {
    const child = spawn(actualCommand, actualArgs, {
      cwd,
      stdio: capture ? "pipe" : "inherit",
      shell: needsWindowsShell(actualCommand),
    });

    let stdout = "";
    let stderr = "";

    if (capture) {
      child.stdout?.on("data", (data) => {
        stdout += data.toString();
      });
      child.stderr?.on("data", (data) => {
        stderr += data.toString();
      });
    }

    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout.trim());
      } else {
        const errorMsg = `Command failed with exit code ${code}${stderr ? `:\n${stderr}` : ""}`;
        reject(new Error(errorMsg));
      }
    });

    child.on("error", (err) => {
      reject(err);
    });
  });
}

export const DEFAULT_CLASP_CONFIG = {
  $schema: "https://json.schemastore.org/clasp.json",
  scriptId: "{{ input your script id of apps-script }}",
  rootDir: "dist",
};

export async function fallbackClaspJson(
  outputDir: string,
  existingClaspJson: { [key: string]: unknown } | null,
): Promise<void> {
  const claspJsonPath = path.join(outputDir, ".clasp-dev.json");
  const fallbackJson = existingClaspJson
    ? {
        ...DEFAULT_CLASP_CONFIG,
        ...existingClaspJson,
        scriptId:
          (existingClaspJson.scriptId as string) ||
          "{{ input your script id of apps-script }}",
      }
    : DEFAULT_CLASP_CONFIG;

  const content = JSON.stringify(fallbackJson, null, 2);
  await fs.writeFile(claspJsonPath, content, { encoding: "utf-8" });
  consola.warn(
    "Falling back to template .clasp-dev.json. Please set `scriptId` manually.",
  );
}
