import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { confirm, select } from "@inquirer/prompts";
import { consola } from "consola";
import ejs from "ejs";
import { glob } from "glob";
import type {
  ClaspOption,
  PackageManager,
  ProjectOptions,
  TemplateType,
} from "../types";
import { resolveDlxCommand } from "./utils/packageManager";
import {
  fallbackClaspJson,
  isValidProjectName,
  runCommand,
} from "./utils/runtime";

export type { ClaspOption, PackageManager, ProjectOptions, TemplateType };

/**
 * Thrown when the user cancels an interactive operation inside `generateProject`.
 */
export class OperationCancelledError extends Error {
  constructor(message = "Operation cancelled.") {
    super(message);
    this.name = "OperationCancelledError";
  }
}

/**
 * Thrown when the target project directory already exists.
 */
export class ProjectExistsError extends Error {
  readonly projectName: string;

  constructor(projectName: string) {
    super(`Directory ${projectName} already exists.`);
    this.name = "ProjectExistsError";
    this.projectName = projectName;
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_TEMPLATE_TYPES: ReadonlySet<string> = new Set<TemplateType>([
  "server-ts",
  "server-js",
  "server-ciderjs",
  "webhook",
  "automation",
  "sheet-db",
  "react",
  "react-ciderjs",
  "vue",
  "vue-ciderjs",
  "html-js",
]);

const VALID_PACKAGE_MANAGERS: ReadonlySet<string> = new Set<PackageManager>([
  "npm",
  "pnpm",
  "yarn",
]);

const VALID_CLASP_OPTIONS: ReadonlySet<string> = new Set<ClaspOption>([
  "create",
  "list",
  "input",
  "skip",
]);

const SERVER_ONLY_TEMPLATES: ReadonlySet<TemplateType> = new Set([
  "server-ts",
  "server-js",
  "server-ciderjs",
  "webhook",
  "automation",
]);

const CIDERJS_TEMPLATES: ReadonlySet<TemplateType> = new Set([
  "server-ciderjs",
  "webhook",
  "automation",
  "sheet-db",
  "react-ciderjs",
  "vue-ciderjs",
]);

const PRESERVE_IF_EXISTS: ReadonlySet<string> = new Set([
  ".clasp-dev.json",
  ".clasp-prod.json",
  ".clasp.json",
  ".env.dev",
  ".env.prod",
  ".env",
]);

const DGS_SKILL_ARGS = [
  "skills",
  "add",
  "ciderjs/dgs",
  "--skill",
  "dgs",
  "--agent",
  "codex",
  "--copy",
  "-y",
] as const;

function trimEdgeHyphens(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "-") {
    start++;
  }
  while (end > start && value[end - 1] === "-") {
    end--;
  }
  return value.slice(start, end);
}

function toValidPackageName(dirName: string): string {
  const lowered = dirName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-");
  let start = 0;
  while (
    start < lowered.length &&
    (lowered[start] === "." || lowered[start] === "_" || lowered[start] === "-")
  ) {
    start++;
  }
  const trimmed = trimEdgeHyphens(lowered.slice(start));
  return trimmed || "gas-project";
}

function validateProjectOptions(options: ProjectOptions): void {
  if (
    typeof options.projectName !== "string" ||
    !isValidProjectName(options.projectName)
  ) {
    throw new Error("Invalid project name");
  }
  if (!VALID_TEMPLATE_TYPES.has(options.templateType)) {
    throw new Error(
      `Invalid project template: ${String(options.templateType)}`,
    );
  }
  if (!VALID_PACKAGE_MANAGERS.has(options.packageManager)) {
    throw new Error(
      `Invalid package manager: ${String(options.packageManager)}`,
    );
  }
  if (!VALID_CLASP_OPTIONS.has(options.clasp)) {
    throw new Error(`Invalid clasp option: ${String(options.clasp)}`);
  }
}

async function installDgsSkill(
  dlxCommand: string,
  outputDir: string,
): Promise<boolean> {
  const [dlxBin, ...dlxBaseArgs] = dlxCommand.split(" ");
  const manualCommand = `${dlxCommand} ${DGS_SKILL_ARGS.join(" ")}`;
  consola.start("Installing ciderjs/dgs Agent Skill...");
  try {
    await runCommand(
      dlxBin as string,
      [...dlxBaseArgs, ...DGS_SKILL_ARGS],
      outputDir,
    );
    consola.success("ciderjs/dgs Agent Skill installed successfully.");
    return true;
  } catch (e) {
    consola.warn(
      `Failed to install ciderjs/dgs Agent Skill. Continuing without it. You can add it later with:\n  ${manualCommand}`,
    );
    consola.debug(e);
    return false;
  }
}

async function handleClaspSetup(
  claspOption: ProjectOptions["clasp"],
  projectName: string,
  outputDir: string,
  claspProjectId: string | undefined,
  packageManager: ProjectOptions["packageManager"] = "npm",
): Promise<void> {
  if (claspOption === "skip") {
    return;
  }

  const [cmd, ...baseArgs] =
    packageManager === "npm"
      ? ["npx"]
      : packageManager === "pnpm"
        ? ["pnpm", "dlx"]
        : ["yarn", "dlx"];

  const npxLikeCommand = [cmd, ...baseArgs].join(" ");

  consola.start(
    `Setting up .clasp-dev.json with \`${npxLikeCommand} @google/clasp\`...`,
  );

  const claspJsonPath = path.join(outputDir, ".clasp-dev.json");
  let existingClaspJson: {
    scriptId: string;
    [key: string]: string | string[];
  } | null = null;

  try {
    const existingContent = await fs.readFile(claspJsonPath, "utf-8");
    existingClaspJson = JSON.parse(existingContent);
  } catch {
    // No existing .clasp-dev.json, which is fine.
  }

  if (claspOption === "create" || claspOption === "list") {
    try {
      await runCommand(
        cmd,
        [...baseArgs, "@google/clasp", "-P", ".clasp-dev.json", "status"],
        outputDir,
      );
    } catch {
      consola.error(
        `It seems you are not logged in to clasp. Please run \`${npxLikeCommand} @google/clasp login\` and try again.`,
      );
      await fallbackClaspJson(outputDir, existingClaspJson);
      return;
    }
  }

  let scriptId: string | undefined;

  switch (claspOption) {
    case "create": {
      let tempDir: string | null = null;
      try {
        tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "gasbombe-clasp-"));
        const result = await runCommand(
          cmd,
          [
            ...baseArgs,
            "@google/clasp",
            "create",
            "--title",
            projectName,
            "--type",
            "standalone",
          ],
          tempDir,
          true,
        );
        const match = result.match(/Created new script: .+\/d\/(.+)\/edit/);
        if (match?.[1]) {
          scriptId = match[1];
          consola.info(`Created new Apps Script project with ID: ${scriptId}`);
        } else {
          throw new Error("Could not parse scriptId from clasp output.");
        }
      } catch (e) {
        consola.error("Failed to create new Apps Script project.", e);
        await fallbackClaspJson(outputDir, existingClaspJson);
        return;
      } finally {
        if (tempDir) {
          try {
            await fs.rm(tempDir, { recursive: true, force: true });
          } catch {
            // Best-effort cleanup of temporary clasp directory.
          }
        }
      }
      break;
    }

    case "list":
      try {
        const listOutput = await runCommand(
          cmd,
          [...baseArgs, "@google/clasp", "list"],
          outputDir,
          true,
        );
        const projects = listOutput
          .split("\n")
          .slice(1) // Skip header
          .map((line) => {
            const parts = line.split(" - ");
            if (parts.length >= 2) {
              const name = parts[0]?.trim();
              const url = parts[1]?.trim();
              if (!name || !url) return null;

              const match = url.match(/\/d\/(.+)\/edit/);
              const scriptId = match?.[1];

              if (scriptId) {
                return { name, value: scriptId };
              }
            }
            return null;
          })
          .filter((p): p is { name: string; value: string } => p !== null);

        if (projects.length === 0) {
          consola.warn(
            "No existing Apps Script projects found. Please create one first.",
          );
          await fallbackClaspJson(outputDir, existingClaspJson);
          return;
        }

        scriptId = await select({
          message: "Choose an existing Apps Script project:",
          choices: projects,
        });
      } catch (e) {
        consola.error("Failed to list Apps Script projects.", e);
        await fallbackClaspJson(outputDir, existingClaspJson);
        return;
      }
      break;

    case "input":
      scriptId = claspProjectId;
      break;
  }

  if (scriptId) {
    let claspJson: { scriptId: string; [key: string]: string | string[] } = {
      scriptId,
    };
    let successMessage = `.clasp-dev.json created successfully with scriptId: ${scriptId}`;

    if (existingClaspJson) {
      claspJson = { ...existingClaspJson, scriptId };
      successMessage = `.clasp-dev.json updated successfully with scriptId: ${scriptId}`;
    } else {
      try {
        const existingContent = await fs.readFile(claspJsonPath, "utf-8");
        const currentClaspJson = JSON.parse(existingContent);
        claspJson = { ...currentClaspJson, scriptId };
        successMessage = `.clasp-dev.json updated successfully with scriptId: ${scriptId}`;
      } catch {
        // If file doesn't exist or is invalid, we'll just create a new one.
      }
    }

    const claspJsonContent = JSON.stringify(claspJson, null, 2);
    await fs.writeFile(claspJsonPath, claspJsonContent, { encoding: "utf-8" });
    consola.success(successMessage);
  }
}

/**
 * Generate a new Google Apps Script project from template
 */
export async function generateProject(options: ProjectOptions): Promise<void> {
  validateProjectOptions(options);

  const {
    projectName,
    packageManager,
    templateType,
    clasp,
    claspProjectId,
    install,
    git = true,
    withDgs = false,
  } = options;

  const outputDir = path.resolve(process.cwd(), projectName);
  const isCurrentDir = outputDir === process.cwd();
  const packageName = toValidPackageName(path.basename(outputDir));
  const templateBaseDir = path.resolve(__dirname, "..", "dist", "templates");
  const commonTemplateDir = path.resolve(templateBaseDir, "common");
  const specificTemplateDir = path.resolve(templateBaseDir, templateType);

  const catalogPath = path.resolve(__dirname, "..", "dist", "catalog.json");
  const catalogJson = await fs.readFile(catalogPath, "utf-8");
  const catalog = JSON.parse(catalogJson) as Record<string, string>;

  consola.start(
    `Creating a new Project for GoogleAppsScript in ${outputDir}...`,
  );

  if (isCurrentDir) {
    let files: string[] = [];
    try {
      files = await fs.readdir(outputDir);
    } catch {
      // Directory does not exist, then mkdir will create it.
    }

    if (files.length > 0) {
      consola.warn(
        "Current directory is not empty. Existing files may be overwritten (existing .clasp*.json and .env* files are preserved).",
      );
      const proceed = await confirm({
        message: "Current directory is not empty. Proceed anyway?",
        default: false,
      });

      if (!proceed) {
        consola.warn("Operation cancelled.");
        throw new OperationCancelledError();
      }
    }
  } else {
    let dirExists = false;
    try {
      await fs.access(outputDir);
      dirExists = true;
    } catch {
      // Directory does not exist, which is what we want.
    }
    if (dirExists) {
      throw new ProjectExistsError(projectName);
    }
  }

  await fs.mkdir(outputDir, { recursive: true });

  const isServerOnly = SERVER_ONLY_TEMPLATES.has(templateType);
  const isCiderjs = CIDERJS_TEMPLATES.has(templateType);
  const dlxCommand = resolveDlxCommand(packageManager);

  let hasDgsSkill = false;
  if (isCiderjs && withDgs) {
    hasDgsSkill = await installDgsSkill(dlxCommand, outputDir);
  }

  consola.info(`Generating project files from template '${templateType}'...`);

  const ejsData = {
    projectName: packageName,
    templateType,
    packageManager,
    dlxCommand,
    biomeVersion: catalog["@biomejs/biome"]?.replace("^", "") || "2.0.0",
    isServerOnly,
    isCiderjs,
    hasDgsSkill,
  };
  const templateDirs = [commonTemplateDir, specificTemplateDir];
  for (const dir of templateDirs) {
    const files = await glob("./**/*", {
      cwd: dir,
      nodir: true,
      dot: true,
    });

    for (const file of files) {
      const relativePath = path.relative(dir, path.resolve(dir, file));
      const isEjsTemplate = relativePath.endsWith(".ejs");
      const relativeOutputPath = isEjsTemplate
        ? relativePath.replace(/\.ejs$/, "")
        : relativePath;
      const templatePath = path.join(dir, relativePath);
      const outputPath = path.join(outputDir, relativeOutputPath);

      if (PRESERVE_IF_EXISTS.has(relativeOutputPath)) {
        try {
          await fs.access(outputPath);
          consola.info(`Preserving existing ${relativeOutputPath}.`);
          continue;
        } catch {
          // File does not exist yet; proceed with template creation.
        }
      }

      await fs.mkdir(path.dirname(outputPath), { recursive: true });

      if (isEjsTemplate) {
        const templateContent = await fs.readFile(templatePath, {
          encoding: "utf-8",
        });
        const renderedContent = ejs.render(templateContent, ejsData);
        await fs.writeFile(outputPath, renderedContent, { encoding: "utf-8" });
      } else {
        await fs.copyFile(templatePath, outputPath);
      }
    }
  }

  await handleClaspSetup(
    clasp,
    packageName,
    outputDir,
    claspProjectId,
    packageManager,
  );

  if (install) {
    consola.start(`Installing dependencies with ${packageManager}...`);
    try {
      await runCommand(packageManager, ["install"], outputDir);
      consola.success(`Dependencies installed successfully.`);
    } catch (e) {
      consola.fail("Failed to install dependencies. Please do it manually.");
      consola.error(e);
    }
  }

  if (git) {
    let hasExistingGitDir = false;
    try {
      await fs.access(path.join(outputDir, ".git"));
      hasExistingGitDir = true;
    } catch {
      // No existing .git directory.
    }

    if (hasExistingGitDir) {
      consola.info(
        "Existing Git repository detected. Skipping Git initialization.",
      );
    } else {
      consola.start(`Initializing Git repository...`);
      try {
        await runCommand("git", ["init"], outputDir);
        await runCommand("git", ["add", "-A"], outputDir);
        await runCommand(
          "git",
          ["commit", "-m", "Initial commit from gasbombe"],
          outputDir,
        );
        consola.success(`Git repository initialized successfully.`);
      } catch (e) {
        consola.fail(
          "Failed to initialize Git repository. Please do it manually.",
        );
        consola.error(e);
      }
    }
  }

  consola.success(`Project '${projectName}' created successfully!`);

  const messages: string[] = [];
  !isCurrentDir && messages.push(`  cd ${projectName}`);
  !install && messages.push(`  ${packageManager} install`);
  !isServerOnly && messages.push(`  ${packageManager} dev`);

  if (messages.length > 0) {
    consola.log(`\nTo get started, run:\n`);
    for (const message of messages) {
      consola.log(message);
    }
    consola.log("");
    consola.log(`...and write your GAS code!`);
  } else {
    consola.log(`\nTo get started, write your GAS code in \`src/\`!`);
  }
}
