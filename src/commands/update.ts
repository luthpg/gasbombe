import { consola } from "consola";
import { type ClaspExecResult, execClasp } from "../utils/clasp";
import {
  assertValidEnv,
  type GasEnv,
  isValidDeploymentId,
  loadDeploymentId,
} from "../utils/envFile";

export interface UpdateCommandOptions {
  cwd?: string;
  description?: string;
  envVars?: NodeJS.ProcessEnv;
  execClaspFn?: (
    args: string[],
    options: { cwd: string; capture?: boolean },
  ) => Promise<ClaspExecResult>;
}

/**
 * Update an existing GAS deployment using GAS_DEPLOYMENT_ID from process.env or .env.<env>.
 */
export async function runUpdateCommand(
  envArg = "dev",
  options: UpdateCommandOptions = {},
): Promise<void> {
  assertValidEnv(envArg);
  const env: GasEnv = envArg;
  const cwd = options.cwd ?? process.cwd();
  const envFile = `.env.${env}`;
  const claspJsonFile = `.clasp-${env}.json`;

  const deploymentId = await loadDeploymentId(cwd, env, options.envVars);
  if (!deploymentId) {
    throw new Error(
      `GAS_DEPLOYMENT_ID is not set in ${envFile} or environment. Run \`gasbombe deploy ${env}\` or \`gasbombe env ${env}\` first.`,
    );
  }
  if (!isValidDeploymentId(deploymentId)) {
    throw new Error("GAS_DEPLOYMENT_ID contains invalid characters.");
  }

  const args = ["-P", claspJsonFile, "update-deployment", deploymentId];
  if (options.description) {
    args.push("-d", options.description);
  }

  consola.start(
    `Updating ${env} deployment (${deploymentId}) with ${claspJsonFile}...`,
  );
  const runner = options.execClaspFn ?? execClasp;
  const result = await runner(args, { cwd, capture: false });
  if (result.exitCode !== 0) {
    throw new Error(
      `clasp update-deployment failed with exit code ${result.exitCode}.`,
    );
  }
  consola.success(`Updated ${env} deployment (${deploymentId}).`);
}
