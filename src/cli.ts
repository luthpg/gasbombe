#!/usr/bin/env node

import { confirm, input, select } from "@inquirer/prompts";
import { Command } from "commander";
import { version } from "../package.json";
import type { ClaspOption, PackageManager, TemplateType } from "../types/index";
import { generateProject } from "./index";

/**
 * CLI entry point for gasbombe
 */
export async function main(): Promise<void> {
  const program = new Command();

  program.version(version, "-v, --version");

  program
    .description("Create project for GoogleAppsScript")
    .option(
      "-n, --name [projectName]",
      'Project name or nested relative path what you want to generate\n* Must be ".", a folder name, or a nested relative path (e.g. "apps/my-app"); parent ("..") and absolute paths are not allowed.',
      "",
    )
    .option(
      "-p, --pkg [packageManager]",
      'Package manager what you want to use ("npm" | "pnpm" | "yarn")',
      "",
    )
    .option(
      "-t, --template [templateType]",
      'Project template label ("server-ts" | "server-js" | "server-ciderjs" | "webhook" | "automation" | "sheet-db" | "react" | "react-ciderjs" | "vue" | "vue-ciderjs" | "html-js")',
      "",
    )
    .option(
      "-c, --clasp [claspSetupCommand]",
      'Setup command how you want to use for Apps Script Project (create project | select project | input project id | skip)\n* If you use "create" or "select", you need to login to clasp first',
      "",
    )
    .option(
      "--skipInstall",
      "Skip install dependencies after generating the project",
      false,
    )
    .option(
      "-g, --git [boolean]",
      "Initialize Git repository after generating the project",
    )
    .option(
      "--skipGit",
      "Skip Git repository initialization after generating the project",
      false,
    )
    .addHelpText(
      "after",
      "\nDocumentation: https://ciderlabs.link/docs/gasbombe",
    )
    .action(async (_param, command: Command) => {
      let {
        name: projectName,
        pkg: packageManager,
        template: templateType,
        clasp,
        skipInstall,
        git,
        skipGit,
      } = command.opts<{
        name: string;
        pkg: PackageManager;
        template: TemplateType;
        clasp: ClaspOption;
        skipInstall: boolean;
        git?: boolean | string;
        skipGit?: boolean;
      }>();

      let claspProjectId: string | undefined;

      try {
        const isValidProjectName = (name: string): boolean => {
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
        };

        projectName ||= await input({
          message: "Input project name what you want to generate...",
          validate: (value) => {
            if (isValidProjectName(value)) {
              return true;
            }
            return 'Project name must be ".", a folder name, or a nested relative path (e.g. "apps/my-app") without ".." or absolute paths.';
          },
        });
        if (!isValidProjectName(projectName)) {
          throw Error("Invalid project name");
        }

        templateType ||= await select<TemplateType>({
          message: "Choice project template...",
          choices: [
            {
              name: "ts",
              value: "server-ts",
              description: "TypeScript (only Server-Side)",
            },
            {
              name: "js",
              value: "server-js",
              description: "JavaScript (only Server-Side)",
            },
            {
              name: "server-ciderjs",
              value: "server-ciderjs",
              description: "TypeScript with CiderJS (only Server-Side)",
            },
            {
              name: "webhook",
              value: "webhook",
              description:
                "Webhook Bot for Google Chat / LINE / Slack / Discord (CiderJS Server-Side)",
            },
            {
              name: "automation",
              value: "automation",
              description:
                "Scheduled Batch, Gmail & Form Trigger Automation (CiderJS Server-Side)",
            },
            {
              name: "sheet-db",
              value: "sheet-db",
              description:
                "Spreadsheet DB Ledger with Guided Input, Diff Preview & Audit Logs (React + CiderJS)",
            },
            {
              name: "react",
              value: "react",
              description: "TSX-React (Client-Side & Server-Side)",
            },
            {
              name: "react-ciderjs",
              value: "react-ciderjs",
              description: "TSX-React with CiderJS (Client-Side & Server-Side)",
            },
            {
              name: "vue",
              value: "vue",
              description: "Vue3 (Client-Side & Server-Side)",
            },
            {
              name: "vue-ciderjs",
              value: "vue-ciderjs",
              description: "Vue3 with CiderJS (Client-Side & Server-Side)",
            },
            {
              name: "html-js",
              value: "html-js",
              description: "HTML with JavaScript (Client-Side & Server-Side)",
            },
          ],
        });
        const templateTypes: TemplateType[] = [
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
        ];
        if (!templateTypes.includes(templateType)) {
          throw Error("Invalid project template");
        }

        clasp ||= await select<ClaspOption>({
          message:
            'How do you want to set up the Apps Script project?\n* If you use "create" or "select", you need to login to clasp first',
          choices: [
            {
              name: "[NEW] Create a new Apps Script project (need `npx @google/clasp login`)",
              value: "create",
              description:
                "Runs `npx @google/clasp create` to generate a new project.",
            },
            {
              name: "[SELECT] Use an existing Apps Script project (need `npx @google/clasp login`)",
              value: "list",
              description:
                "Runs `npx @google/clasp list` and lets you choose from your projects.",
            },
            {
              name: "[INPUT] Input Script ID manually",
              value: "input",
              description: "Manually provide an existing Script ID.",
            },
            {
              name: "[NONE] Skip for now",
              value: "skip",
              description:
                "Create a `.clasp.json` file without Apps Script project ID.",
            },
          ],
        });
        const claspOptions: ClaspOption[] = ["create", "list", "input", "skip"];
        if (!claspOptions.includes(clasp)) {
          throw Error("Invalid clasp option");
        }

        if (clasp === "input") {
          claspProjectId = await input({
            message: "Input Apps Script project ID...",
            required: false,
          });
        }

        if (
          packageManager === ("" as PackageManager) &&
          clasp !== "create" &&
          clasp !== "list" &&
          skipInstall
        ) {
          packageManager = "npm";
        }

        if (
          packageManager == null ||
          packageManager === ("" as PackageManager)
        ) {
          const selected = await select<PackageManager | null>({
            message: "Choice package manager what you want to use...",
            choices: [
              { name: "npm", value: "npm" },
              { name: "pnpm", value: "pnpm" },
              { name: "yarn", value: "yarn" },
              {
                name: "skip",
                value: null,
                description: "Skip installation for now",
              },
            ],
          });
          if (selected === null) {
            skipInstall = true;
            packageManager = "npm";
          } else {
            packageManager = selected;
          }
        }

        const packageManagers: PackageManager[] = ["npm", "pnpm", "yarn"];
        if (!packageManagers.includes(packageManager)) {
          throw Error("Invalid package manager");
        }

        let initGit: boolean;
        if (skipGit || git === false || git === "false") {
          initGit = false;
        } else if (git === true || git === "true") {
          initGit = true;
        } else {
          initGit = await confirm({
            message: "Initialize Git repository?",
            default: true,
          });
        }

        await generateProject({
          projectName,
          packageManager,
          templateType,
          clasp,
          claspProjectId,
          install: !skipInstall,
          git: initGit,
        });
      } catch (e) {
        (e as Error).message === "User force closed the prompt with SIGINT" &&
          process.exit(0);
        throw e as Error;
      }
    });

  program.parse(process.argv);
}

main();
