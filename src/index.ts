import { spawn } from "node:child_process";
import fs from "node:fs/promises";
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

export type { ClaspOption, PackageManager, ProjectOptions, TemplateType };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Check if current OS is Windows
 */
export function isWindows(): boolean {
  return process.platform === "win32";
}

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
      shell: isWindows(),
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
      const tempClaspJsonPath = path.join(outputDir, ".clasp.json");
      let legacyClaspJsonContent: string | null = null;
      try {
        await fs.access(tempClaspJsonPath);
        legacyClaspJsonContent = await fs.readFile(tempClaspJsonPath, "utf-8");
      } catch {
        // No existing .clasp.json, which is fine.
      }

      try {
        if (legacyClaspJsonContent !== null) {
          await fs.unlink(tempClaspJsonPath);
        }

        const result = await runCommand(
          cmd,
          [
            ...baseArgs,
            "@google/clasp",
            "create",
            "--title",
            `"${projectName}"`,
            "--type",
            "standalone",
          ],
          outputDir,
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
        try {
          await fs.unlink(tempClaspJsonPath);
        } catch {
          // No temporary .clasp.json to clean up.
        }
        if (legacyClaspJsonContent !== null) {
          await fs.writeFile(tempClaspJsonPath, legacyClaspJsonContent, {
            encoding: "utf-8",
          });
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
export async function generateProject({
  projectName,
  packageManager,
  templateType,
  clasp,
  claspProjectId,
  install,
  git = true,
}: ProjectOptions): Promise<void> {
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
        process.exit(0);
      }
    }
  } else {
    try {
      await fs.access(outputDir);
      consola.error(`Directory ${projectName} already exists.`);
      process.exit(1);
    } catch {
      // Directory does not exist, which is what we want.
    }
  }

  await fs.mkdir(outputDir, { recursive: true });
  consola.info(`Generating project files from template '${templateType}'...`);

  const isServerOnly = SERVER_ONLY_TEMPLATES.has(templateType);
  const isCiderjs = CIDERJS_TEMPLATES.has(templateType);
  const ejsData = {
    projectName: packageName,
    templateType,
    packageManager,
    biomeVersion: catalog["@biomejs/biome"]?.replace("^", "") || "2.0.0",
    isServerOnly,
    isCiderjs,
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
      const relativeOutputPath = relativePath.replace(/\.ejs$/, "");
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

      const templateContent = await fs.readFile(templatePath, {
        encoding: "utf-8",
      });
      const renderedContent = ejs.render(templateContent, ejsData);
      await fs.writeFile(outputPath, renderedContent, { encoding: "utf-8" });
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
          ["commit", "-m", '"Initial commit from gasbombe"'],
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
