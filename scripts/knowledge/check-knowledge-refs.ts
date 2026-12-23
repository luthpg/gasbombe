import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT_DIR = process.cwd();

const ROOT_ENTRY_DOCS = ["AGENTS.md", "GEMINI.md", "CLAUDE.md"];
const KNOWLEDGE_SCAN_DIRS = [".ai", path.join(".agents", "skills")];

const ROOT_PATH_PREFIXES = [
  "src/",
  "types/",
  "tests/",
  "scripts/",
  "template-projects/",
  ".ai/",
  ".agents/skills/",
  ".github/",
  ".docs/",
  "dist/",
];

const ROOT_EXACT_FILES = new Set([
  "AGENTS.md",
  "README.md",
  "README.ja.md",
  "package.json",
  "tsconfig.json",
  "tsdown.config.ts",
  "vitest.config.ts",
  "biome.json",
  "turbo.json",
  "pnpm-workspace.yaml",
  ".npmignore",
  ".gitignore",
  ".markdownlint-cli2.jsonc",
  "LICENSE",
]);

interface RefError {
  file: string;
  line: number;
  ref: string;
  reason: string;
}

const gitIgnoreCache = new Map<string, boolean>();

function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

function isGitIgnored(repoRelPath: string): boolean {
  const normalized = toPosix(repoRelPath).replace(/^\.\//, "");
  const cached = gitIgnoreCache.get(normalized);
  if (cached !== undefined) {
    return cached;
  }

  try {
    execFileSync("git", ["check-ignore", "--quiet", "--", normalized], {
      cwd: ROOT_DIR,
      stdio: "ignore",
    });
    gitIgnoreCache.set(normalized, true);
    return true;
  } catch {
    gitIgnoreCache.set(normalized, false);
    return false;
  }
}

function collectMarkdownFiles(dirPath: string, results: string[]): void {
  if (!fs.existsSync(dirPath)) {
    return;
  }

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    const repoRel = toPosix(path.relative(ROOT_DIR, fullPath));

    if (repoRel.startsWith("template-projects/") || isGitIgnored(repoRel)) {
      continue;
    }

    if (entry.isDirectory()) {
      collectMarkdownFiles(fullPath, results);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      results.push(fullPath);
    }
  }
}

function getTargetFiles(): string[] {
  const files: string[] = [];

  for (const name of ROOT_ENTRY_DOCS) {
    const fullPath = path.join(ROOT_DIR, name);
    if (fs.existsSync(fullPath) && !isGitIgnored(name)) {
      files.push(fullPath);
    }
  }

  for (const relDir of KNOWLEDGE_SCAN_DIRS) {
    collectMarkdownFiles(path.join(ROOT_DIR, relDir), files);
  }

  return files.sort();
}

function hasPlaceholderOrGlob(value: string): boolean {
  return /[*<>[\]{}$%()]|\.\.\./.test(value);
}

function isExternalLink(target: string): boolean {
  return (
    target.startsWith("http://") ||
    target.startsWith("https://") ||
    target.startsWith("mailto:") ||
    target.startsWith("#") ||
    target.startsWith("data:")
  );
}

function stripFragmentAndQuery(target: string): string {
  const noHash = target.split("#")[0] ?? "";
  return noHash.split("?")[0] ?? "";
}

function checkRelativeLink(
  filePath: string,
  repoRelFile: string,
  lineNumber: number,
  rawTarget: string,
  errors: RefError[],
): void {
  const target = rawTarget.trim();
  if (target.length === 0 || isExternalLink(target)) {
    return;
  }

  if (target.startsWith("file:///")) {
    errors.push({
      file: repoRelFile,
      line: lineNumber,
      ref: target,
      reason:
        "Local file:/// link is forbidden; use a relative repository path.",
    });
    return;
  }

  const cleanTarget = stripFragmentAndQuery(target);
  if (cleanTarget.length === 0 || hasPlaceholderOrGlob(cleanTarget)) {
    return;
  }

  const resolved = path.resolve(path.dirname(filePath), cleanTarget);
  const relFromRoot = toPosix(path.relative(ROOT_DIR, resolved));

  if (relFromRoot.startsWith("..")) {
    errors.push({
      file: repoRelFile,
      line: lineNumber,
      ref: target,
      reason: "Relative link points outside the repository root.",
    });
    return;
  }

  if (isGitIgnored(relFromRoot)) {
    return;
  }

  if (!fs.existsSync(resolved)) {
    errors.push({
      file: repoRelFile,
      line: lineNumber,
      ref: target,
      reason: `Target does not exist (resolved to '${relFromRoot}').`,
    });
  }
}

function looksLikeRootPath(token: string): boolean {
  if (ROOT_EXACT_FILES.has(token)) {
    return true;
  }
  return ROOT_PATH_PREFIXES.some((prefix) => token.startsWith(prefix));
}

function checkInlineCodePath(
  repoRelFile: string,
  lineNumber: number,
  rawCode: string,
  errors: RefError[],
): void {
  const trimmed = rawCode.trim();
  if (
    trimmed.length === 0 ||
    /\s|["'`|,]/.test(trimmed) ||
    trimmed.includes("://") ||
    hasPlaceholderOrGlob(trimmed)
  ) {
    return;
  }

  // Strip optional line suffix like :123 or #L10-L20
  const withoutFragment = trimmed.split("#")[0] ?? "";
  const candidate = withoutFragment.replace(/:\d+(?::\d+)?$/, "");

  if (!looksLikeRootPath(candidate)) {
    return;
  }

  const normalized = candidate.replace(/\/+$/, "");
  if (
    normalized.length === 0 ||
    isGitIgnored(candidate) ||
    isGitIgnored(normalized) ||
    isGitIgnored(`${normalized}/`)
  ) {
    return;
  }

  const resolved = path.join(ROOT_DIR, normalized);
  if (!fs.existsSync(resolved)) {
    errors.push({
      file: repoRelFile,
      line: lineNumber,
      ref: trimmed,
      reason: `Referenced path '${normalized}' does not exist.`,
    });
  }
}

function inspectFile(filePath: string, errors: RefError[]): void {
  const repoRelFile = toPosix(path.relative(ROOT_DIR, filePath));
  const content = fs.readFileSync(filePath, "utf-8");
  const lines = content.split(/\r?\n/);

  let inFence = false;
  let fenceChar = "";
  let fenceLength = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const lineNumber = i + 1;

    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch?.[1]) {
      const marker = fenceMatch[1][0] ?? "";
      const length = fenceMatch[1].length;
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
        fenceLength = length;
      } else if (
        marker === fenceChar &&
        length >= fenceLength &&
        /^\s*(`{3,}|~{3,})\s*$/.test(line)
      ) {
        inFence = false;
        fenceChar = "";
        fenceLength = 0;
      }
      continue;
    }

    if (inFence) {
      continue;
    }

    // 1. Markdown links: [label](target)
    const linkRegex = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let linkMatch: RegExpExecArray | null = linkRegex.exec(line);
    while (linkMatch !== null) {
      const target = linkMatch[1];
      if (target != null) {
        checkRelativeLink(filePath, repoRelFile, lineNumber, target, errors);
      }
      linkMatch = linkRegex.exec(line);
    }

    // 2. Forbid bare file:/// URLs outside inline code spans and markdown link targets
    const lineWithoutLinkTargets = line.replace(/\]\([^)]*\)/g, "]()");
    const lineWithoutInlineCode = lineWithoutLinkTargets.replace(
      /`[^`]*`/g,
      "",
    );
    if (lineWithoutInlineCode.includes("file:///")) {
      errors.push({
        file: repoRelFile,
        line: lineNumber,
        ref: "file:///",
        reason:
          "Local file:/// URL is forbidden in repository knowledge documents.",
      });
    }

    // 3. Backtick inline code spans (outside Markdown link targets)
    const codeRegex = /`([^`]+)`/g;
    let codeMatch: RegExpExecArray | null = codeRegex.exec(
      lineWithoutLinkTargets,
    );
    while (codeMatch !== null) {
      const code = codeMatch[1];
      if (code != null) {
        checkInlineCodePath(repoRelFile, lineNumber, code, errors);
      }
      codeMatch = codeRegex.exec(lineWithoutLinkTargets);
    }
  }
}

function main(): void {
  const targetFiles = getTargetFiles();
  if (targetFiles.length === 0) {
    console.error("No knowledge markdown files found to verify.");
    process.exit(1);
  }

  const errors: RefError[] = [];
  for (const file of targetFiles) {
    inspectFile(file, errors);
  }

  if (errors.length > 0) {
    console.error(
      `❌ Knowledge reference check failed (${errors.length} issue(s) across ${targetFiles.length} file(s)):`,
    );
    for (const err of errors) {
      console.error(`  - ${err.file}:${err.line} [${err.ref}] ${err.reason}`);
    }
    process.exit(1);
  }

  console.log(
    `✅ Knowledge reference check passed (${targetFiles.length} file(s) scanned, 0 broken references).`,
  );
}

main();
