import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

type Severity = "REQUIRED" | "RECOMMENDED" | "CHECK_IF_SPEC_CHANGED";

interface DocSyncRule {
  id: string;
  severity: Severity;
  description: string;
  match: (filePath: string) => boolean;
  docs: string[];
}

const RULES: DocSyncRule[] = [
  {
    id: "public-api-and-manifest",
    severity: "REQUIRED",
    description: "Public API, CLI options, exported types, or package.json",
    match: (f) =>
      f === "src/index.ts" ||
      f === "src/cli.ts" ||
      f === "types/index.ts" ||
      f === "package.json",
    docs: [
      "README.md",
      "README.ja.md",
      ".ai/api-contract.md",
      ".ai/invariants.md",
    ],
  },
  {
    id: "templates-and-ai-files",
    severity: "RECOMMENDED",
    description: "Template copy pipeline or template-projects/ai-files",
    match: (f) =>
      f === "scripts/copyTemplates.ts" ||
      f.startsWith("template-projects/ai-files/"),
    docs: [".ai/architecture.md", ".ai/patterns.md"],
  },
  {
    id: "build-and-workspace-config",
    severity: "REQUIRED",
    description: "TypeScript, unbuild, Turborepo, or workspace catalog config",
    match: (f) =>
      f === "tsconfig.json" ||
      f === "build.config.ts" ||
      f === "turbo.json" ||
      f === "pnpm-workspace.yaml",
    docs: [".ai/invariants.md", ".ai/pitfalls/packaging-and-types.md"],
  },
  {
    id: "tests-and-vitest-config",
    severity: "CHECK_IF_SPEC_CHANGED",
    description: "Root test suites or Vitest configuration",
    match: (f) => f === "vitest.config.ts" || f.startsWith("tests/"),
    docs: [".ai/testing.md"],
  },
  {
    id: "github-workflows",
    severity: "REQUIRED",
    description: "GitHub Actions CI / Publish workflows",
    match: (f) =>
      f.startsWith(".github/workflows/") &&
      (f.endsWith(".yml") || f.endsWith(".yaml")),
    docs: [".ai/pitfalls/workflow-ci.md"],
  },
];

interface CliOptions {
  base: string | undefined;
  ci: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  let base: string | undefined;
  let ci = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--ci") {
      ci = true;
    } else if (arg === "--base") {
      const next = argv[i + 1];
      if (next == null || next.startsWith("--")) {
        console.error("Missing value for --base");
        process.exit(1);
      }
      base = next;
      i++;
    } else if (arg?.startsWith("--base=")) {
      base = arg.slice("--base=".length);
    }
  }

  return { base, ci };
}

function runGit(args: string[]): string {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd: process.cwd(),
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function refExists(ref: string): boolean {
  try {
    runGit(["rev-parse", "--verify", "--quiet", ref]);
    return true;
  } catch {
    return false;
  }
}

function normalizeGitPath(raw: string): string {
  const trimmed = raw.trim();
  const unquoted =
    trimmed.startsWith('"') && trimmed.endsWith('"')
      ? trimmed.slice(1, -1)
      : trimmed;
  return unquoted.replace(/\\/g, "/");
}

function collectChangedFiles(
  base: string | undefined,
  ci: boolean,
): {
  files: string[];
  mode: string;
} {
  const changed = new Set<string>();
  const modes: string[] = [];

  if (base != null && base.length > 0) {
    if (refExists(base)) {
      const diffOut = runGit([
        "diff",
        "--name-only",
        "--no-renames",
        `${base}...HEAD`,
      ]);
      for (const line of diffOut.split(/\r?\n/)) {
        const file = normalizeGitPath(line);
        if (file.length > 0) {
          changed.add(file);
        }
      }
      modes.push(`diff ${base}...HEAD`);
    } else if (ci) {
      console.error(
        `❌ Base ref '${base}' could not be resolved in --ci mode. Ensure actions/checkout uses 'fetch-depth: 0' and the base ref exists.`,
      );
      process.exit(1);
    } else {
      console.warn(
        `⚠️  Base ref '${base}' not found; falling back to working tree & latest commit inspection.`,
      );
      if (refExists("HEAD")) {
        const treeOut = runGit([
          "diff-tree",
          "--no-commit-id",
          "--name-only",
          "-r",
          "HEAD",
        ]);
        for (const line of treeOut.split(/\r?\n/)) {
          const file = normalizeGitPath(line);
          if (file.length > 0) {
            changed.add(file);
          }
        }
        modes.push("commit HEAD");
      }
    }
  }

  // Always include staged, unstaged, and untracked working-tree changes
  const statusOut = runGit(["status", "--porcelain", "-uall"]);
  let statusCount = 0;
  for (const line of statusOut.split(/\r?\n/)) {
    if (line.length < 4) {
      continue;
    }
    const payload = line.slice(3);
    const arrowIndex = payload.indexOf(" -> ");
    if (arrowIndex >= 0) {
      const oldFile = normalizeGitPath(payload.slice(0, arrowIndex));
      const newFile = normalizeGitPath(payload.slice(arrowIndex + 4));
      if (oldFile.length > 0) {
        changed.add(oldFile);
        statusCount++;
      }
      if (newFile.length > 0) {
        changed.add(newFile);
        statusCount++;
      }
    } else {
      const file = normalizeGitPath(payload);
      if (file.length > 0) {
        changed.add(file);
        statusCount++;
      }
    }
  }
  if (statusCount > 0) {
    modes.push("working-tree");
  }

  // Local fallback when no --base is passed and working tree is clean: inspect HEAD~1...HEAD
  if (base == null && changed.size === 0 && refExists("HEAD~1")) {
    const lastOut = runGit([
      "diff",
      "--name-only",
      "--no-renames",
      "HEAD~1...HEAD",
    ]);
    for (const line of lastOut.split(/\r?\n/)) {
      const file = normalizeGitPath(line);
      if (file.length > 0) {
        changed.add(file);
      }
    }
    modes.push("diff HEAD~1...HEAD");
  }

  return {
    files: [...changed].sort(),
    mode: modes.length > 0 ? modes.join(" + ") : "none",
  };
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const { files, mode } = collectChangedFiles(options.base, options.ci);

  if (files.length === 0) {
    console.log(`✅ Doc-sync check passed (no changed files detected).`);
    return;
  }

  const changedSet = new Set(files);
  let hasRequiredFailure = false;
  let warningCount = 0;

  console.log(
    `Doc-sync check (${mode}): ${files.length} changed file(s) inspected.`,
  );

  for (const rule of RULES) {
    const matchedFiles = files.filter((file) => rule.match(file));
    if (matchedFiles.length === 0) {
      continue;
    }

    const updatedDocs = rule.docs.filter(
      (doc) =>
        changedSet.has(doc) && fs.existsSync(path.join(process.cwd(), doc)),
    );
    if (updatedDocs.length > 0) {
      console.log(
        `  ✅ [${rule.severity}] ${rule.id}: synced via ${updatedDocs.join(", ")}`,
      );
      continue;
    }

    const prefix = rule.severity === "REQUIRED" ? "❌" : "⚠️ ";
    const log = rule.severity === "REQUIRED" ? console.error : console.warn;
    log(`  ${prefix} [${rule.severity}] ${rule.id} (${rule.description})`);
    log(`     Changed: ${matchedFiles.join(", ")}`);
    log(`     Expected at least one updated doc: ${rule.docs.join(", ")}`);

    if (rule.severity === "REQUIRED") {
      hasRequiredFailure = true;
    } else {
      warningCount++;
    }
  }

  if (hasRequiredFailure) {
    console.error(
      "\nDoc-sync gate detected missing REQUIRED documentation updates.",
    );
    console.error(
      "Update the relevant README / .ai/ doc (see .ai/workflows/doc-sync.md) before merging.",
    );
    if (options.ci) {
      process.exit(1);
    }
    console.warn(
      "(Running in local non-CI mode; pass --ci to enforce non-zero exit code.)",
    );
    return;
  }

  if (warningCount > 0) {
    console.log(
      `✅ Doc-sync check passed with ${warningCount} advisory warning(s).`,
    );
  } else {
    console.log("✅ Doc-sync check passed (all matched rules synchronized).");
  }
}

main();
