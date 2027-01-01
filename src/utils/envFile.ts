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

interface ParsedEnvLine {
  prefix: string;
  key: string;
  value: string;
  inlineComment: string;
}

function parseEnvLine(line: string): ParsedEnvLine | null {
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.startsWith("#")) {
    return null;
  }
  const eqIndex = line.indexOf("=");
  if (eqIndex === -1) {
    return null;
  }

  const rawLeft = line.slice(0, eqIndex);
  let keyCandidate = rawLeft.trim();
  if (keyCandidate.startsWith("export")) {
    const afterExport = keyCandidate.slice("export".length);
    if (afterExport.length > 0 && /\s/.test(afterExport[0] as string)) {
      keyCandidate = afterExport.trim();
    }
  }
  if (keyCandidate === "" || /\s/.test(keyCandidate)) {
    return null;
  }

  const prefix = line.slice(0, eqIndex + 1);
  const rawRight = line.slice(eqIndex + 1);
  const rhsLeadingTrimmed = rawRight.trimStart();

  if (rhsLeadingTrimmed.startsWith('"') || rhsLeadingTrimmed.startsWith("'")) {
    const quote = rhsLeadingTrimmed[0] as string;
    let closeIndex = -1;
    for (let i = 1; i < rhsLeadingTrimmed.length; i++) {
      const ch = rhsLeadingTrimmed[i];
      if (ch === "\\" && quote === '"' && i + 1 < rhsLeadingTrimmed.length) {
        i++;
        continue;
      }
      if (ch === quote) {
        closeIndex = i;
        break;
      }
    }
    if (closeIndex !== -1) {
      const value = rhsLeadingTrimmed.slice(1, closeIndex).trim();
      const rest = rhsLeadingTrimmed.slice(closeIndex + 1);
      const inlineComment = rest.trimStart().startsWith("#") ? rest : "";
      return { prefix, key: keyCandidate, value, inlineComment };
    }
  }

  const hashIndex = rawRight.indexOf("#");
  if (hashIndex !== -1) {
    const beforeHash = rawRight.slice(0, hashIndex);
    const value = beforeHash.trim();
    let wsStart = beforeHash.length;
    while (
      wsStart > 0 &&
      (beforeHash[wsStart - 1] === " " || beforeHash[wsStart - 1] === "\t")
    ) {
      wsStart--;
    }
    const inlineComment = `${beforeHash.slice(wsStart)}${rawRight.slice(hashIndex)}`;
    return { prefix, key: keyCandidate, value, inlineComment };
  }

  return {
    prefix,
    key: keyCandidate,
    value: rawRight.trim(),
    inlineComment: "",
  };
}

/**
 * Read a key's value from .env file content without modifying comments or unrelated keys.
 * Matches Node's process.loadEnvFile() semantics: supports optional `export ` prefix,
 * strips unquoted inline `#` comments, and uses last-wins for duplicate keys.
 */
export function readEnvValue(content: string, key: string): string | undefined {
  const lines = content.split(/\r?\n/);
  let found: string | undefined;
  for (const line of lines) {
    const parsed = parseEnvLine(line);
    if (parsed && parsed.key === key) {
      found = parsed.value === "" ? undefined : parsed.value;
    }
  }
  return found;
}

/**
 * Insert or update a key in .env content while preserving comments, blank lines,
 * line endings, optional `export ` prefix, inline comments, and all unrelated keys.
 * When duplicate keys exist, updates the last matching line (last-wins).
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

  let lastMatchIndex = -1;
  let lastParsed: ParsedEnvLine | null = null;
  for (let i = 0; i < rawLines.length; i++) {
    const parsed = parseEnvLine(rawLines[i] as string);
    if (parsed && parsed.key === key) {
      lastMatchIndex = i;
      lastParsed = parsed;
    }
  }

  const nextLines = [...rawLines];
  if (lastMatchIndex !== -1 && lastParsed) {
    nextLines[lastMatchIndex] =
      `${lastParsed.prefix}${value}${lastParsed.inlineComment}`;
  } else {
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
