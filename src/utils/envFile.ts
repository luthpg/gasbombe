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

type QuoteChar = '"' | "'" | "`";

interface ParsedEnvLine {
  prefix: string;
  key: string;
  value: string;
  inlineComment: string;
  unclosedQuote: QuoteChar | null;
}

interface EnvEntry {
  startIndex: number;
  endIndex: number;
  prefix: string;
  key: string;
  value: string;
  inlineComment: string;
}

function isQuoteChar(ch: string | undefined): ch is QuoteChar {
  return ch === '"' || ch === "'" || ch === "`";
}

function findClosingQuoteIndex(
  text: string,
  quote: QuoteChar,
  startIndex = 0,
): number {
  return text.indexOf(quote, startIndex);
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

  if (isQuoteChar(rhsLeadingTrimmed[0])) {
    const quote = rhsLeadingTrimmed[0];
    const closeIndex = findClosingQuoteIndex(rhsLeadingTrimmed, quote, 1);
    if (closeIndex !== -1) {
      const value = rhsLeadingTrimmed.slice(1, closeIndex).trim();
      const rest = rhsLeadingTrimmed.slice(closeIndex + 1);
      const inlineComment = rest.trimStart().startsWith("#") ? rest : "";
      return {
        prefix,
        key: keyCandidate,
        value,
        inlineComment,
        unclosedQuote: null,
      };
    }
    return {
      prefix,
      key: keyCandidate,
      value: rhsLeadingTrimmed.slice(1),
      inlineComment: "",
      unclosedQuote: quote,
    };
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
    return {
      prefix,
      key: keyCandidate,
      value,
      inlineComment,
      unclosedQuote: null,
    };
  }

  return {
    prefix,
    key: keyCandidate,
    value: rawRight.trim(),
    inlineComment: "",
    unclosedQuote: null,
  };
}

function scanEnvEntries(lines: string[]): EnvEntry[] {
  const entries: EnvEntry[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const parsed = parseEnvLine(line);
    if (!parsed) {
      continue;
    }
    const entry: EnvEntry = {
      startIndex: i,
      endIndex: i,
      prefix: parsed.prefix,
      key: parsed.key,
      value: parsed.value,
      inlineComment: parsed.inlineComment,
    };

    if (parsed.unclosedQuote !== null) {
      const quote = parsed.unclosedQuote;
      let closeLineIndex = -1;
      let closeCharIndex = -1;
      for (let j = i + 1; j < lines.length; j++) {
        const idx = findClosingQuoteIndex(lines[j] as string, quote, 0);
        if (idx !== -1) {
          closeLineIndex = j;
          closeCharIndex = idx;
          break;
        }
      }

      if (closeLineIndex !== -1) {
        const middleLines = lines.slice(i + 1, closeLineIndex);
        const closingLine = lines[closeLineIndex] as string;
        const closingPart = closingLine.slice(0, closeCharIndex);
        entry.value = [entry.value, ...middleLines, closingPart].join("\n");
        entry.endIndex = closeLineIndex;
        const rest = closingLine.slice(closeCharIndex + 1);
        entry.inlineComment = rest.trimStart().startsWith("#") ? rest : "";
        entries.push(entry);
        i = closeLineIndex;
        continue;
      }

      // Unclosed quote before EOF: fall back to single-line semantics (matching Node's parseEnv)
      // so subsequent independent keys are parsed and preserved intact.
      const eqIndex = line.indexOf("=");
      entry.value = line.slice(eqIndex + 1).trim();
    }

    entries.push(entry);
  }

  return entries;
}

/**
 * Read a key's value from .env file content without modifying comments or unrelated keys.
 * Matches Node's process.loadEnvFile() semantics: supports optional `export ` prefix,
 * skips lines inside multi-line quoted values, strips unquoted inline `#` comments,
 * and uses last-wins for duplicate keys.
 */
export function readEnvValue(content: string, key: string): string | undefined {
  const lines = content.split(/\r?\n/);
  let found: string | undefined;
  for (const entry of scanEnvEntries(lines)) {
    if (entry.key === key) {
      const trimmed = entry.value.trim();
      found = trimmed === "" ? undefined : trimmed;
    }
  }
  return found;
}

/**
 * Insert or update a key in .env content while preserving comments, blank lines,
 * line endings, optional `export ` prefix, inline comments, multi-line quoted values,
 * and all unrelated keys.
 * When duplicate keys exist, updates the last matching top-level entry (last-wins).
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

  let lastEntry: EnvEntry | null = null;
  for (const entry of scanEnvEntries(rawLines)) {
    if (entry.key === key) {
      lastEntry = entry;
    }
  }

  const nextLines = [...rawLines];
  if (lastEntry !== null) {
    nextLines.splice(
      lastEntry.startIndex,
      lastEntry.endIndex - lastEntry.startIndex + 1,
      `${lastEntry.prefix}${value}${lastEntry.inlineComment}`,
    );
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
