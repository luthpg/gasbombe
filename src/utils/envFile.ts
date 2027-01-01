import fs from "node:fs/promises";
import path from "node:path";

export type GasEnv = "dev" | "prod";

const VALID_ENVS: ReadonlySet<string> = new Set(["dev", "prod"]);
const SAFE_ID_REGEX = /^[A-Za-z0-9_-]+$/;

export function isValidEnv(value: string): value is GasEnv {
  return VALID_ENVS.has(value);
}

export function assertValidEnv(value: string): asserts value is GasEnv {
  if (!isValidEnv(value)) {
    throw new Error(
      `Invalid environment "${value}". Expected one of: dev, prod.`,
    );
  }
}

export function isValidDeploymentId(value: string): boolean {
  return SAFE_ID_REGEX.test(value);
}

export function isValidScriptId(value: string): boolean {
  return SAFE_ID_REGEX.test(value);
}

export function getEnvFilePath(cwd: string, env: GasEnv): string {
  return path.join(cwd, `.env.${env}`);
}

export function getClaspJsonPath(cwd: string, env: GasEnv): string {
  return path.join(cwd, `.clasp-${env}.json`);
}

function stripQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Read a key's value from .env file content without modifying comments or unrelated keys.
 */
export function readEnvValue(content: string, key: string): string | undefined {
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) {
      continue;
    }
    const currentKey = line.slice(0, eqIndex).trim();
    if (currentKey === key) {
      const value = stripQuotes(line.slice(eqIndex + 1));
      return value === "" ? undefined : value;
    }
  }
  return undefined;
}

/**
 * Insert or update a key in .env content while preserving comments, blank lines,
 * line endings, and all unrelated keys.
 */
export function upsertEnvValue(
  content: string,
  key: string,
  value: string,
): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  if (content === "") {
    return `${key}=${value}${eol}`;
  }

  const hasTrailingNewline = content.endsWith("\n");
  const rawLines = content.split(/\r?\n/);
  if (hasTrailingNewline && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  let updated = false;
  const nextLines = rawLines.map((line) => {
    if (updated) {
      return line;
    }
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      return line;
    }
    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) {
      return line;
    }
    const currentKey = line.slice(0, eqIndex).trim();
    if (currentKey === key) {
      updated = true;
      return `${key}=${value}`;
    }
    return line;
  });

  if (!updated) {
    nextLines.push(`${key}=${value}`);
  }

  return `${nextLines.join(eol)}${eol}`;
}

export async function readEnvFile(filePath: string): Promise<string> {
  try {
    return await fs.readFile(filePath, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return "";
    }
    throw err;
  }
}

export async function writeEnvValue(
  filePath: string,
  key: string,
  value: string,
): Promise<void> {
  const existing = await readEnvFile(filePath);
  const nextContent = upsertEnvValue(existing, key, value);
  await fs.writeFile(filePath, nextContent, "utf-8");
}

/**
 * Load GAS_DEPLOYMENT_ID with process.env taking precedence over .env.<env>.
 */
export async function loadDeploymentId(
  cwd: string,
  env: GasEnv,
  envVars: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  const fromEnv = envVars.GAS_DEPLOYMENT_ID?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  const content = await readEnvFile(getEnvFilePath(cwd, env));
  return readEnvValue(content, "GAS_DEPLOYMENT_ID");
}
