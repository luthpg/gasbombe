import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as yaml from "js-yaml";

const DIRS = {
  SRC: "./template-projects",
  DIST: "./dist",
  DIST_TEMPLATES: "./dist/templates",
  WORKSPACE: "./pnpm-workspace.yaml",
};

const SKIP_DIR_NAMES: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".git",
  ".turbo",
  "ai-files",
]);

/**
 * テンプレート内でビルド・コード生成時に生じる一時生成物（POSIX 相対パス）
 */
const SKIP_RELATIVE_PATHS: ReadonlySet<string> = new Set([
  "src/generated",
  "types/appsscript/client.ts",
]);

/**
 * バイナリ拡張子（.ejs を付与せずそのまま fs.copyFileSync でコピーする）
 */
export const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".avif",
  ".bmp",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".wasm",
  ".mp3",
  ".mp4",
  ".wav",
  ".ogg",
  ".webm",
]);

export function isBinaryAsset(filePath: string): boolean {
  return BINARY_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

// 型定義
interface CatalogConfig {
  catalog?: Record<string, string>;
}
interface PackageJson {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  // biome-ignore lint/suspicious/noExplicitAny: package.jsonの型が複雑なため
  [key: string]: any;
}

/**
 * pnpm-workspace.yaml から catalog 情報をロード
 */
export function loadCatalog(
  workspacePath: string = DIRS.WORKSPACE,
): Record<string, string> {
  try {
    const content = fs.readFileSync(workspacePath, {
      encoding: "utf-8",
    });
    const parsed = yaml.load(content) as CatalogConfig;
    return parsed.catalog || {};
  } catch (e) {
    console.error("Failed to load pnpm-workspace.yaml", e);
    process.exit(1);
  }
}

/**
 * package.jsonのバージョン置換を行う
 */
export function processPackageJson(
  packageJson: PackageJson,
  catalog: Record<string, string>,
): PackageJson {
  // nameをテンプレート変数に戻す
  packageJson.name = "<%= projectName %>";

  // 依存関係のバージョン置換関数
  const replaceVersions = (deps?: Record<string, string>) => {
    if (!deps) return;
    for (const [pkg, ver] of Object.entries(deps)) {
      if (ver === "catalog:") {
        if (!catalog[pkg]) {
          console.warn(
            `⚠️  Warning: No catalog version found for '${pkg}'. Keeping 'catalog:'.`,
          );
          continue;
        }
        deps[pkg] = catalog[pkg];
      }
    }
  };

  replaceVersions(packageJson.dependencies);
  replaceVersions(packageJson.devDependencies);

  return packageJson;
}

function shouldSkipRelativePath(relativePosixPath: string): boolean {
  // template-projects/<templateName>/<innerPath...>
  const parts = relativePosixPath.split("/");
  if (parts.length >= 2) {
    const innerPath = parts.slice(1).join("/");
    if (SKIP_RELATIVE_PATHS.has(innerPath)) {
      return true;
    }
  }
  return SKIP_RELATIVE_PATHS.has(relativePosixPath);
}

/**
 * ファイルを再帰的にコピーし、テキストファイルには拡張子 .ejs を付けてリネームします。
 * バイナリ資産は .ejs を付けずにそのままコピーします。
 */
export async function copyAndRenameFilesRecursively(
  sourceDir: string,
  destDir: string,
  catalog: Record<string, string>,
  cleanDest = false,
  rootSourceDir: string = sourceDir,
): Promise<void> {
  if (cleanDest && fs.existsSync(destDir)) {
    fs.rmSync(destDir, { recursive: true, force: true });
    console.log(`Cleaned up old directory: ${destDir}`);
  }
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const items = fs.readdirSync(sourceDir);

  for (const item of items) {
    if (SKIP_DIR_NAMES.has(item)) {
      continue;
    }

    const sourcePath = path.join(sourceDir, item);
    const relativePosix = path
      .relative(rootSourceDir, sourcePath)
      .split(path.sep)
      .join("/");
    if (shouldSkipRelativePath(relativePosix)) {
      continue;
    }

    const destPath = path.join(destDir, item);
    const stats = fs.statSync(sourcePath);

    if (stats.isDirectory()) {
      await copyAndRenameFilesRecursively(
        sourcePath,
        destPath,
        catalog,
        false,
        rootSourceDir,
      );
    } else if (stats.isFile()) {
      if (item === "package.json") {
        const content = fs.readFileSync(sourcePath, "utf-8");
        const parsed = JSON.parse(content) as PackageJson;
        const processed = processPackageJson(parsed, catalog);
        fs.writeFileSync(`${destPath}.ejs`, JSON.stringify(processed, null, 2));
      } else if (isBinaryAsset(item)) {
        fs.copyFileSync(sourcePath, destPath);
      } else if (item.startsWith("common_")) {
        const renamed = path.join(destDir, item.replace("common_", ""));
        const newDestPath = renamed.endsWith(".ejs")
          ? renamed
          : `${renamed}.ejs`;
        fs.copyFileSync(sourcePath, newDestPath);
      } else {
        const newDestPath = destPath.endsWith(".ejs")
          ? destPath
          : `${destPath}.ejs`;
        fs.copyFileSync(sourcePath, newDestPath);
      }
    }
  }
}

export const TEMPLATE_AI_MAPPING: Record<string, string[]> = {
  common: ["base"],
  "server-ts": ["server", "tsconfig"],
  "server-js": ["server"],
  "server-ciderjs": ["server", "tsconfig", "ciderjs"],
  webhook: ["server", "tsconfig", "webhook"],
  automation: ["server", "tsconfig", "automation"],
  "sheet-db": ["spa", "tsconfig", "ciderjs", "ciderjs-spa", "sheet-db"],
  react: ["spa", "tsconfig"],
  vue: ["spa", "tsconfig"],
  "html-js": ["spa", "tsconfig"],
  "react-ciderjs": ["spa", "tsconfig", "ciderjs", "ciderjs-spa"],
  "vue-ciderjs": ["spa", "tsconfig", "ciderjs", "ciderjs-spa"],
};

/**
 * ai-files 配下のファイルを再帰的に対象テンプレートディレクトリにマージコピーし、
 * テキストファイルには拡張子 .ejs を付与します（バイナリはそのままコピー）。
 */
export async function copyAiFilesRecursively(
  srcDir: string,
  destDir: string,
): Promise<void> {
  if (!fs.existsSync(srcDir)) return;
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const items = fs.readdirSync(srcDir);
  for (const item of items) {
    const srcPath = path.join(srcDir, item);
    const destPath = path.join(destDir, item);
    const stats = fs.statSync(srcPath);

    if (stats.isDirectory()) {
      await copyAiFilesRecursively(srcPath, destPath);
    } else if (stats.isFile()) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      if (isBinaryAsset(item)) {
        fs.copyFileSync(srcPath, destPath);
      } else {
        const newDestPath = destPath.endsWith(".ejs")
          ? destPath
          : `${destPath}.ejs`;
        fs.copyFileSync(srcPath, newDestPath);
      }
    }
  }
}

/**
 * TEMPLATE_AI_MAPPING に基づき、ai-files の各モジュールを各テンプレートディレクトリへマージします。
 */
export async function mergeAiFiles(
  options: { srcDir?: string; distTemplatesDir?: string } = {},
): Promise<void> {
  const srcRoot = options.srcDir ?? DIRS.SRC;
  const distTemplatesRoot = options.distTemplatesDir ?? DIRS.DIST_TEMPLATES;

  const aiFilesBaseDir = path.join(srcRoot, "ai-files");
  if (!fs.existsSync(aiFilesBaseDir)) {
    console.log("No ai-files directory found. Skipping ai-files merge.");
    return;
  }

  console.log("Merging ai-files into template directories...");
  for (const [templateName, modules] of Object.entries(TEMPLATE_AI_MAPPING)) {
    const templateDestDir = path.join(distTemplatesRoot, templateName);
    for (const mod of modules) {
      const moduleSrcDir = path.join(aiFilesBaseDir, mod);
      if (fs.existsSync(moduleSrcDir)) {
        await copyAiFilesRecursively(moduleSrcDir, templateDestDir);
        console.log(`Merged ai-files/${mod} -> dist/templates/${templateName}`);
      }
    }
  }
}

function isMainEntry(): boolean {
  const entryArg = process.argv[1];
  if (entryArg == null) return false;
  const normalizedArg = path.resolve(entryArg).replace(/\.ts$/, "");
  const normalizedSelf = path
    .resolve(fileURLToPath(import.meta.url))
    .replace(/\.ts$/, "");
  return normalizedArg === normalizedSelf;
}

if (isMainEntry()) {
  (async () => {
    try {
      console.log(
        `Starting process from ${DIRS.SRC} to ${DIRS.DIST_TEMPLATES}...`,
      );
      const catalog = loadCatalog();
      await copyAndRenameFilesRecursively(
        DIRS.SRC,
        DIRS.DIST_TEMPLATES,
        catalog,
        true,
      );
      fs.mkdirSync(DIRS.DIST, { recursive: true });
      fs.writeFileSync(
        path.join(DIRS.DIST, "catalog.json"),
        JSON.stringify(catalog, null, 2),
      );
      await mergeAiFiles();
      console.log("All files have been copied and renamed successfully.");
    } catch (error) {
      console.error("An error occurred:", error);
      process.exit(1);
    }
  })();
}
