import { spawnSync } from "node:child_process";
import type { PackageManager } from "../../types";

function getRuntimeUserAgent(): string | undefined {
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: Runtime CLI invocation user agent, not a Turborepo build dependency
  return process.env.npm_config_user_agent;
}

function detectInstalledYarnVersion(): string | null {
  try {
    const result = spawnSync("yarn", ["--version"], {
      encoding: "utf-8",
      timeout: 3000,
    });
    if (result.status === 0 && typeof result.stdout === "string") {
      const version = result.stdout.trim();
      return version !== "" ? version : null;
    }
  } catch {
    // Ignore probe errors when yarn is unavailable
  }
  return null;
}

function isYarnModernVersion(version: string): boolean {
  const major = Number.parseInt(version.split(".")[0] ?? "", 10);
  return Number.isFinite(major) && major >= 2;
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
 * Falls back to `npx --yes` for Yarn Classic (v1) or when Yarn version cannot be confirmed as v2+.
 */
export function resolveDlxCommand(
  packageManager: PackageManager,
  userAgent: string | undefined = getRuntimeUserAgent(),
  detectYarnVersion: () => string | null = detectInstalledYarnVersion,
): string {
  if (packageManager === "pnpm") {
    return "pnpm dlx";
  }
  if (packageManager === "yarn") {
    const ua = (userAgent ?? "").toLowerCase();
    if (ua.startsWith("yarn/")) {
      const uaVersion = ua.slice("yarn/".length).split(/\s+/)[0] ?? "";
      return isYarnModernVersion(uaVersion) ? "yarn dlx" : "npx --yes";
    }
    const installedVersion = detectYarnVersion();
    return installedVersion && isYarnModernVersion(installedVersion)
      ? "yarn dlx"
      : "npx --yes";
  }
  return "npx --yes";
}
