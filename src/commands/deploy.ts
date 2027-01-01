import { confirm } from "@inquirer/prompts";
import { consola } from "consola";
import {
  type ClaspExecResult,
  execClasp,
  isPlaceholderScriptId,
  parseDeploymentId,
  readClaspJson,
} from "../utils/clasp";
import {
  assertValidEnv,
  type GasEnv,
  getClaspJsonPath,
  getEnvFilePath,
  isValidDeploymentId,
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

export interface DeployCommandOptions {
  cwd?: string;
  description?: string;
  force?: boolean;
  githubSecrets?: boolean;
  repo?: string;
  yes?: boolean;
  isTTY?: boolean;
  confirmFn?: (message: string) => Promise<boolean>;
  execClaspFn?: (
    args: string[],
    options: { cwd: string; capture?: boolean },
  ) => Promise<ClaspExecResult>;
  checkGhAuthFn?: (cwd: string) => Promise<GhAuthStatus>;
  setGhSecretFn?: (
    name: string,
    value: string,
    options: { cwd: string; repo?: string | undefined },
  ) => Promise<void>;
}

/**
 * Create a new GAS deployment via `clasp create-deployment` and record
 * the resulting GAS_DEPLOYMENT_ID into `.env.<env>` with overwrite protection.
 */
export async function runDeployCommand(
  envArg = "dev",
  options: DeployCommandOptions = {},
): Promise<{ deploymentId: string | null; aborted?: boolean }> {
  assertValidEnv(envArg);
  const env: GasEnv = envArg;
  const cwd = options.cwd ?? process.cwd();
  const claspJsonFile = `.clasp-${env}.json`;
  const envFileName = `.env.${env}`;
  const claspJsonPath = getClaspJsonPath(cwd, env);
  const envFilePath = getEnvFilePath(cwd, env);

  const claspJson = await readClaspJson(claspJsonPath);
  if (!claspJson || isPlaceholderScriptId(claspJson.scriptId)) {
    throw new Error(
      `${claspJsonFile} does not have a valid scriptId. Run \`gasbombe env ${env}\` first.`,
    );
  }

  const existingEnvContent = await readEnvFile(envFilePath);
  const existingDeploymentId = readEnvValue(
    existingEnvContent,
    "GAS_DEPLOYMENT_ID",
  );

  if (existingDeploymentId && !options.force) {
    const interactive =
      (options.isTTY ?? Boolean(process.stdin.isTTY)) && !options.yes;
    if (!interactive) {
      throw new Error(
        `GAS_DEPLOYMENT_ID is already set in ${envFileName} (${existingDeploymentId}). Use \`gasbombe update ${env}\` to keep the existing Web App URL, or pass --force to create a new deployment and overwrite ${envFileName}.`,
      );
    }

    consola.warn(
      `${envFileName} already has GAS_DEPLOYMENT_ID=${existingDeploymentId}. Creating a new deployment will issue a new Web App URL.`,
    );
    const askConfirm =
      options.confirmFn ??
      ((message: string) => confirm({ message, default: false }));
    const proceed = await askConfirm(
      `Create a new ${env} deployment and overwrite GAS_DEPLOYMENT_ID in ${envFileName}?`,
    );
    if (!proceed) {
      consola.info(
        `Aborted. Run \`gasbombe update ${env}\` to update the existing deployment.`,
      );
      return { deploymentId: existingDeploymentId, aborted: true };
    }
  }

  const args = ["-P", claspJsonFile, "create-deployment"];
  if (options.description) {
    args.push("-d", options.description);
  }

  consola.start(`Creating new ${env} deployment with ${claspJsonFile}...`);
  const runner = options.execClaspFn ?? execClasp;
  const result = await runner(args, { cwd, capture: true });
  if (result.exitCode !== 0) {
    throw new Error(
      `clasp create-deployment failed with exit code ${result.exitCode}.`,
    );
  }

  const deploymentId = parseDeploymentId(result.stdout);
  if (!deploymentId || !isValidDeploymentId(deploymentId)) {
    consola.warn(
      `Could not parse Deployment ID from clasp output. Please record GAS_DEPLOYMENT_ID manually in ${envFileName}.`,
    );
    return { deploymentId: null };
  }

  await writeEnvValue(envFilePath, "GAS_DEPLOYMENT_ID", deploymentId);
  consola.success(`Saved GAS_DEPLOYMENT_ID=${deploymentId} to ${envFileName}.`);

  if (options.githubSecrets) {
    const checkAuth = options.checkGhAuthFn ?? checkGhAuth;
    const setSecret = options.setGhSecretFn ?? setGhSecret;
    const ghStatus = await checkAuth(cwd);
    const secretNames = getEnvSecretNames(env);

    if (!ghStatus.available || !ghStatus.authenticated) {
      consola.warn(
        "GitHub CLI (gh) is not installed or not authenticated. Skipping GitHub Secrets registration.",
      );
      const manual = formatManualGhSecretCommands(env, {
        includeDeploymentId: true,
        repo: options.repo,
      });
      for (const cmd of manual) {
        consola.info(`  ${cmd}`);
      }
    } else {
      await setSecret(secretNames.deploymentId, deploymentId, {
        cwd,
        repo: options.repo,
      });
      consola.success(`Registered GitHub Secret: ${secretNames.deploymentId}`);
    }
  }

  return { deploymentId };
}
