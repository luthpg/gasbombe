import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { confirm, input, select } from "@inquirer/prompts";
import { consola } from "consola";
import {
  isPlaceholderScriptId,
  readClaspJson,
  writeClaspJson,
} from "../utils/clasp";
import {
  assertValidEnv,
  type GasEnv,
  getClaspJsonPath,
  getEnvFilePath,
  isValidDeploymentId,
  isValidScriptId,
  readEnvFile,
  readEnvValue,
  writeEnvValue,
} from "../utils/envFile";
import {
  checkGhAuth,
  formatManualGhSecretCommands,
  type GhAuthStatus,
  getEnvSecretNames,
  setGhSecret,
} from "../utils/ghSecrets";

export interface EnvCommandOptions {
  cwd?: string;
  scriptId?: string;
  deploymentId?: string;
  githubSecrets?: boolean;
  includeClasprc?: boolean;
  repo?: string;
  force?: boolean;
  yes?: boolean;
  isTTY?: boolean;
  selectEnvFn?: () => Promise<GasEnv>;
  inputFn?: (options: {
    message: string;
    default?: string | undefined;
  }) => Promise<string>;
  confirmFn?: (message: string, defaultValue?: boolean) => Promise<boolean>;
  checkGhAuthFn?: (cwd: string) => Promise<GhAuthStatus>;
  setGhSecretFn?: (
    name: string,
    value: string,
    options: { cwd: string; repo?: string | undefined },
  ) => Promise<void>;
  clasprcPath?: string;
}

/**
 * Configure .clasp-<env>.json, .env.<env>, and optionally register GitHub Actions Secrets.
 */
export async function runEnvCommand(
  envArg?: string,
  options: EnvCommandOptions = {},
): Promise<{
  env: GasEnv;
  scriptId?: string | undefined;
  deploymentId?: string | undefined;
}> {
  const cwd = options.cwd ?? process.cwd();
  const interactive =
    (options.isTTY ?? Boolean(process.stdin.isTTY)) && !options.yes;

  let env: GasEnv;
  if (envArg) {
    assertValidEnv(envArg);
    env = envArg;
  } else if (interactive) {
    const askEnv =
      options.selectEnvFn ??
      (() =>
        select<GasEnv>({
          message: "Select target GAS environment:",
          choices: [
            {
              name: "dev",
              value: "dev",
              description: "Development (.clasp-dev.json / .env.dev)",
            },
            {
              name: "prod",
              value: "prod",
              description: "Production (.clasp-prod.json / .env.prod)",
            },
          ],
          default: "dev",
        }));
    env = await askEnv();
  } else {
    env = "dev";
  }

  const claspJsonFile = `.clasp-${env}.json`;
  const envFileName = `.env.${env}`;
  const claspJsonPath = getClaspJsonPath(cwd, env);
  const envFilePath = getEnvFilePath(cwd, env);

  const existingClaspJson = await readClaspJson(claspJsonPath);
  const currentScriptId =
    existingClaspJson && !isPlaceholderScriptId(existingClaspJson.scriptId)
      ? (existingClaspJson.scriptId as string)
      : undefined;

  const existingEnvContent = await readEnvFile(envFilePath);
  const currentDeploymentId = readEnvValue(
    existingEnvContent,
    "GAS_DEPLOYMENT_ID",
  );

  const askInput =
    options.inputFn ??
    ((opts: { message: string; default?: string | undefined }) =>
      input({
        message: opts.message,
        ...(opts.default !== undefined ? { default: opts.default } : {}),
      }));
  const askConfirm =
    options.confirmFn ??
    ((message: string, defaultValue = false) =>
      confirm({ message, default: defaultValue }));

  // 1. Script ID (.clasp-<env>.json)
  let nextScriptId = options.scriptId?.trim();
  let shouldWriteScriptId = false;
  if (nextScriptId !== undefined && nextScriptId !== "") {
    if (!isValidScriptId(nextScriptId)) {
      throw new Error("Invalid scriptId format.");
    }
    shouldWriteScriptId = true;
  } else if (interactive) {
    const entered = (
      await askInput({
        message: `Apps Script ID for ${env} (${claspJsonFile}, leave empty to keep/skip):`,
        default: currentScriptId,
      })
    ).trim();
    if (entered !== "" && entered !== currentScriptId) {
      if (!isValidScriptId(entered)) {
        throw new Error("Invalid scriptId format.");
      }
      nextScriptId = entered;
      shouldWriteScriptId = true;
    } else {
      nextScriptId = currentScriptId;
    }
  } else {
    nextScriptId = currentScriptId;
  }

  // 2. Deployment ID (.env.<env>)
  let nextDeploymentId = options.deploymentId?.trim();
  let shouldWriteDeploymentId = false;
  if (nextDeploymentId !== undefined && nextDeploymentId !== "") {
    if (!isValidDeploymentId(nextDeploymentId)) {
      throw new Error("GAS_DEPLOYMENT_ID contains invalid characters.");
    }
    if (
      currentDeploymentId &&
      currentDeploymentId !== nextDeploymentId &&
      !options.force
    ) {
      if (!interactive) {
        throw new Error(
          `GAS_DEPLOYMENT_ID is already set in ${envFileName} (${currentDeploymentId}). Pass --force to overwrite.`,
        );
      }
      const ok = await askConfirm(
        `${envFileName} already has GAS_DEPLOYMENT_ID=${currentDeploymentId}. Overwrite with ${nextDeploymentId}?`,
        false,
      );
      if (!ok) {
        consola.info(`Kept existing GAS_DEPLOYMENT_ID in ${envFileName}.`);
        nextDeploymentId = currentDeploymentId;
      } else {
        shouldWriteDeploymentId = true;
      }
    } else {
      shouldWriteDeploymentId = true;
    }
  } else if (interactive) {
    const entered = (
      await askInput({
        message: `GAS_DEPLOYMENT_ID for ${env} (${envFileName}, optional):`,
        default: currentDeploymentId,
      })
    ).trim();
    if (entered !== "" && entered !== currentDeploymentId) {
      if (!isValidDeploymentId(entered)) {
        throw new Error("GAS_DEPLOYMENT_ID contains invalid characters.");
      }
      nextDeploymentId = entered;
      shouldWriteDeploymentId = true;
    } else {
      nextDeploymentId = currentDeploymentId;
    }
  } else {
    nextDeploymentId = currentDeploymentId;
  }

  // Persist validated configuration only after all guards and prompts pass
  if (shouldWriteScriptId && nextScriptId) {
    await writeClaspJson(claspJsonPath, nextScriptId);
    consola.success(`Updated ${claspJsonFile} with scriptId: ${nextScriptId}`);
  }
  if (shouldWriteDeploymentId && nextDeploymentId) {
    await writeEnvValue(envFilePath, "GAS_DEPLOYMENT_ID", nextDeploymentId);
    consola.success(`Updated GAS_DEPLOYMENT_ID in ${envFileName}.`);
  }

  // 3. Optional GitHub Secrets registration
  let shouldRegisterSecrets: boolean;
  if (typeof options.githubSecrets === "boolean") {
    shouldRegisterSecrets = options.githubSecrets;
  } else if (interactive) {
    shouldRegisterSecrets = await askConfirm(
      `Register ${env} secrets to GitHub Actions via \`gh secret set\`?`,
      false,
    );
  } else {
    shouldRegisterSecrets = false;
  }

  if (shouldRegisterSecrets) {
    const checkAuth = options.checkGhAuthFn ?? checkGhAuth;
    const setSecret = options.setGhSecretFn ?? setGhSecret;
    const ghStatus = await checkAuth(cwd);
    const secretNames = getEnvSecretNames(env);

    const claspContent = await fs
      .readFile(claspJsonPath, "utf-8")
      .catch(() => null);
    const hasValidClasp = claspContent !== null && nextScriptId !== undefined;

    if (!ghStatus.available || !ghStatus.authenticated) {
      consola.warn(
        "GitHub CLI (gh) is not installed or not authenticated. Run the following commands manually:",
      );
      const manual = formatManualGhSecretCommands(env, {
        includeClaspJson: hasValidClasp,
        includeDeploymentId: Boolean(nextDeploymentId),
        includeClasprc: Boolean(options.includeClasprc),
        repo: options.repo,
      });
      for (const cmd of manual) {
        consola.info(`  ${cmd}`);
      }
    } else {
      if (hasValidClasp && claspContent) {
        await setSecret(secretNames.claspJson, claspContent, {
          cwd,
          repo: options.repo,
        });
        consola.success(`Registered GitHub Secret: ${secretNames.claspJson}`);
      }
      if (nextDeploymentId) {
        await setSecret(secretNames.deploymentId, nextDeploymentId, {
          cwd,
          repo: options.repo,
        });
        consola.success(
          `Registered GitHub Secret: ${secretNames.deploymentId}`,
        );
      }

      let uploadClasprc = Boolean(options.includeClasprc);
      if (!uploadClasprc && interactive) {
        uploadClasprc = await askConfirm(
          "Also register ~/.clasprc.json as CLASPRC_JSON?",
          false,
        );
      }
      if (uploadClasprc) {
        const clasprcPath =
          options.clasprcPath ?? path.join(os.homedir(), ".clasprc.json");
        let clasprcContent: string | null = null;
        try {
          clasprcContent = await fs.readFile(clasprcPath, "utf-8");
        } catch {
          consola.warn(
            `Could not read ${clasprcPath}. Run \`clasp login\` first and register CLASPRC_JSON manually.`,
          );
        }
        if (clasprcContent !== null) {
          await setSecret("CLASPRC_JSON", clasprcContent, {
            cwd,
            repo: options.repo,
          });
          consola.success("Registered GitHub Secret: CLASPRC_JSON");
        }
      }
    }
  }

  return { env, scriptId: nextScriptId, deploymentId: nextDeploymentId };
}
