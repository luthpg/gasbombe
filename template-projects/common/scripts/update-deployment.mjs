import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const VALID_ENVS = new Set(["dev", "prod"]);
const env = process.argv[2] ?? "dev";

if (!VALID_ENVS.has(env)) {
  console.error(
    `Error: Invalid environment "${env}". Expected one of: dev, prod.`,
  );
  process.exit(1);
}

const envFile = `.env.${env}`;
const claspJsonFile = `.clasp-${env}.json`;

try {
  process.loadEnvFile(envFile);
} catch (err) {
  if (err?.code !== "ENOENT") {
    throw err;
  }
}

const deploymentId = process.env.GAS_DEPLOYMENT_ID?.trim();
if (!deploymentId) {
  console.error(
    `Error: GAS_DEPLOYMENT_ID is not set in ${envFile} or environment.`,
  );
  process.exit(1);
}
if (!/^[A-Za-z0-9_-]+$/.test(deploymentId)) {
  console.error("Error: GAS_DEPLOYMENT_ID contains invalid characters.");
  process.exit(1);
}

function resolveClaspBin() {
  let dir = process.cwd();
  while (true) {
    const pkgDir = path.join(dir, "node_modules", "@google", "clasp");
    const pkgPath = path.join(pkgDir, "package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const binEntry = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.clasp;
      if (!binEntry) {
        throw new Error("Could not find clasp bin entry in @google/clasp.");
      }
      return path.resolve(pkgDir, binEntry);
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("Could not locate node_modules/@google/clasp.");
}

const claspBin = resolveClaspBin();
try {
  execFileSync(
    process.execPath,
    [claspBin, "-P", claspJsonFile, "update-deployment", deploymentId],
    {
      stdio: "inherit",
    },
  );
} catch (err) {
  process.exit(typeof err?.status === "number" ? err.status : 1);
}
