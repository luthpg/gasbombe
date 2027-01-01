import { spawn } from "node:child_process";
import type { GasEnv } from "./envFile";

export interface GhAuthStatus {
  available: boolean;
  authenticated: boolean;
}

export async function checkGhAuth(cwd: string): Promise<GhAuthStatus> {
  return new Promise((resolve) => {
    const child = spawn("gh", ["auth", "status"], {
      cwd,
      stdio: "ignore",
    });

    child.on("error", () => {
      resolve({ available: false, authenticated: false });
    });

    child.on("close", (code) => {
      resolve({ available: true, authenticated: code === 0 });
    });
  });
}

/**
 * Register a GitHub Actions secret via `gh secret set` passing the value over stdin
 * so secret material never appears in process arguments.
 */
export async function setGhSecret(
  name: string,
  value: string,
  options: { cwd: string; repo?: string | undefined },
): Promise<void> {
  const args = ["secret", "set", name];
  if (options.repo) {
    args.push("--repo", options.repo);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const settleResolve = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const settleReject = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const child = spawn("gh", args, {
      cwd: options.cwd,
      stdio: ["pipe", "inherit", "pipe"],
    });

    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    child.on("error", (err) => {
      settleReject(err);
    });

    child.stdin?.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED") {
        return;
      }
      settleReject(err);
    });

    child.on("close", (code) => {
      if (code === 0) {
        settleResolve();
      } else {
        settleReject(
          new Error(
            `gh secret set ${name} failed with exit code ${code}${stderr ? `: ${stderr.trim()}` : ""}`,
          ),
        );
      }
    });

    child.stdin?.write(value);
    child.stdin?.end();
  });
}

export function getEnvSecretNames(env: GasEnv): {
  claspJson: string;
  deploymentId: string;
} {
  const suffix = env.toUpperCase();
  return {
    claspJson: `CLASP_JSON_${suffix}`,
    deploymentId: `GAS_DEPLOYMENT_ID_${suffix}`,
  };
}

export function formatManualGhSecretCommands(
  env: GasEnv,
  options: {
    includeClaspJson?: boolean;
    includeDeploymentId?: boolean;
    includeClasprc?: boolean;
    repo?: string | undefined;
  },
): string[] {
  const repoFlag = options.repo ? ` --repo ${options.repo}` : "";
  const secretNames = getEnvSecretNames(env);
  const commands: string[] = [];

  if (options.includeClasprc) {
    commands.push(
      `gh secret set CLASPRC_JSON${repoFlag} < "$HOME/.clasprc.json"`,
    );
  }
  if (options.includeClaspJson) {
    commands.push(
      `gh secret set ${secretNames.claspJson}${repoFlag} < ".clasp-${env}.json"`,
    );
  }
  if (options.includeDeploymentId) {
    commands.push(`gh secret set ${secretNames.deploymentId}${repoFlag}`);
  }
  return commands;
}
