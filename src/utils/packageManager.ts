import type { PackageManager } from "../../types";

function getRuntimeUserAgent(): string | undefined {
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: Runtime CLI invocation user agent, not a Turborepo build dependency
  return process.env.npm_config_user_agent;
}

/**
 * Detect the invoking package manager from npm_config_user_agent.
 */
export function detectPackageManagerFromUserAgent(
  userAgent: string | undefined = getRuntimeUserAgent(),
): PackageManager {
  const ua = (userAgent ?? "").toLowerCase();
  if (ua.startsWith("pnpm/")) {
    return "pnpm";
  }
  if (ua.startsWith("yarn/")) {
    return "yarn";
  }
  return "npm";
}

/**
 * Resolve the one-off package runner command (npx / pnpm dlx / yarn dlx)
 * for the selected package manager.
 * Falls back to `npx --yes` for Yarn Classic (v1), which does not support `yarn dlx`.
 */
export function resolveDlxCommand(
  packageManager: PackageManager,
  userAgent: string | undefined = getRuntimeUserAgent(),
): string {
  if (packageManager === "pnpm") {
    return "pnpm dlx";
  }
  if (packageManager === "yarn") {
    const ua = (userAgent ?? "").toLowerCase();
    if (ua.startsWith("yarn/1.")) {
      return "npx --yes";
    }
    return "yarn dlx";
  }
  return "npx --yes";
}
