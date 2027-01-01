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

/**
 * 外部取得スキル内の `<%` を `<%%` へエスケープし、テンプレート展開時の EJS 構文衝突を防ぐ。
 */
export function escapeEjsTags(content: string): string {
  return content.replaceAll("<%", "<%%");
}

function copyFileAsEjs(
  srcPath: string,
  destPath: string,
  escapeEjs: boolean,
): void {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  if (escapeEjs) {
    const content = fs.readFileSync(srcPath, "utf-8");
    fs.writeFileSync(destPath, escapeEjsTags(content), "utf-8");
    return;
  }
  fs.copyFileSync(srcPath, destPath);
}

/**
 * ファイルを再帰的にコピーし、拡張子 .ejs を付けてリネームします。
 * 元のフォルダ構造は維持されます。
 * @param sourceDir 現在処理中のソースディレクトリ
 * @param destDir 対応する出力先ディレクトリ
 * @param catalog pnpm-workspace.yaml からロード済みの catalog マップ
 * @param cleanDest 出力先ディレクトリを事前にクリーンするか（ルート階層のみ true）
 */
async function copyAndRenameFilesRecursively(
  sourceDir: string,
  destDir: string,
  catalog: Record<string, string>,
  cleanDest = false,
): Promise<void> {
  if (cleanDest && fs.existsSync(destDir)) {
    fs.rmSync(destDir, { recursive: true, force: true });
    console.log(`Cleaned up old directory: ${destDir}`);
  }
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const items = fs.readdirSync(sourceDir);
  const skipDirNames = [
    "node_modules",
    "dist",
    "build",
    "coverage",
    ".git",
    ".turbo",
    "ai-files",
  ];

  for (const item of items) {
    if (skipDirNames.includes(item)) {
      continue;
    }

    const sourcePath = path.join(sourceDir, item);
    const destPath = path.join(destDir, item);
    const stats = fs.statSync(sourcePath);

    if (stats.isDirectory()) {
      await copyAndRenameFilesRecursively(sourcePath, destPath, catalog, false);
    } else if (stats.isFile()) {
      if (item === "package.json") {
        const content = fs.readFileSync(sourcePath, "utf-8");
        const parsed = JSON.parse(content) as PackageJson;
        const processed = processPackageJson(parsed, catalog);
        fs.writeFileSync(`${destPath}.ejs`, JSON.stringify(processed, null, 2));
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
  webhook: ["server", "tsconfig", "webhook", "dgs"],
  automation: ["server", "tsconfig", "automation", "dgs"],
  "sheet-db": ["spa", "tsconfig", "ciderjs", "ciderjs-spa", "sheet-db"],
  react: ["spa", "tsconfig"],
  vue: ["spa", "tsconfig"],
  "html-js": ["spa", "tsconfig"],
  "react-ciderjs": ["spa", "tsconfig", "ciderjs", "ciderjs-spa"],
  "vue-ciderjs": ["spa", "tsconfig", "ciderjs", "ciderjs-spa"],
};

/**
 * ai-files 配下のファイルを再帰的に対象テンプレートディレクトリにマージコピーし、拡張子 .ejs を付与します。
 */
export async function copyAiFilesRecursively(
  srcDir: string,
  destDir: string,
  options: { escapeEjs?: boolean; escapeUnderPathSegment?: string } = {},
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
    const nextEscape =
      Boolean(options.escapeEjs) ||
      (options.escapeUnderPathSegment != null &&
        item === options.escapeUnderPathSegment);

    if (stats.isDirectory()) {
      await copyAiFilesRecursively(srcPath, destPath, {
        ...options,
        escapeEjs: nextEscape,
      });
    } else if (stats.isFile()) {
      const newDestPath = destPath.endsWith(".ejs")
        ? destPath
        : `${destPath}.ejs`;
      copyFileAsEjs(srcPath, newDestPath, nextEscape);
    }
  }
}

/**
 * TEMPLATE_AI_MAPPING に基づき、ai-files の各モジュールを各テンプレートディレクトリへマージします。
 */
export async function mergeAiFiles(
  options: {
    srcDir?: string;
    distTemplatesDir?: string;
    requireDgsSkill?: boolean;
  } = {},
): Promise<void> {
  const srcRoot = options.srcDir ?? DIRS.SRC;
  const distTemplatesRoot = options.distTemplatesDir ?? DIRS.DIST_TEMPLATES;
  const requireDgsSkill =
    options.requireDgsSkill ?? process.env.REQUIRE_DGS_SKILL === "true";

  const aiFilesBaseDir = path.join(srcRoot, "ai-files");
  if (!fs.existsSync(aiFilesBaseDir)) {
    console.log("No ai-files directory found. Skipping ai-files merge.");
    return;
  }

  const dgsSkillSrc = path.join(
    aiFilesBaseDir,
    "ciderjs",
    ".agents",
    "skills",
    "dgs",
  );
  const dgsSkillManifest = path.join(dgsSkillSrc, "SKILL.md");
  const hasDgsSkill = fs.existsSync(dgsSkillManifest);

  if (requireDgsSkill && !hasDgsSkill) {
    throw new Error(
      `REQUIRE_DGS_SKILL=true, but ${dgsSkillManifest} was not found. Run 'pnpm dlx skills add ciderjs/dgs --skill dgs --agent codex --copy -y' in template-projects/ai-files/ciderjs before building.`,
    );
  }

  console.log("Merging ai-files into template directories...");
  for (const [templateName, modules] of Object.entries(TEMPLATE_AI_MAPPING)) {
    const templateDestDir = path.join(distTemplatesRoot, templateName);
    for (const mod of modules) {
      if (mod === "dgs") {
        if (!hasDgsSkill) {
          console.log(
            `Skipping optional dgs skill for dist/templates/${templateName} (not fetched locally).`,
          );
          continue;
        }
        await copyAiFilesRecursively(
          dgsSkillSrc,
          path.join(templateDestDir, ".agents", "skills", "dgs"),
          { escapeEjs: true },
        );
        const skillsLockSrc = path.join(
          aiFilesBaseDir,
          "ciderjs",
          "skills-lock.json",
        );
        if (fs.existsSync(skillsLockSrc)) {
          copyFileAsEjs(
            skillsLockSrc,
            path.join(templateDestDir, "skills-lock.json.ejs"),
            true,
          );
        }
        console.log(
          `Merged ai-files/ciderjs (dgs) -> dist/templates/${templateName}`,
        );
        continue;
      }

      const moduleSrcDir = path.join(aiFilesBaseDir, mod);
      if (fs.existsSync(moduleSrcDir)) {
        await copyAiFilesRecursively(
          moduleSrcDir,
          templateDestDir,
          mod === "ciderjs" ? { escapeUnderPathSegment: "dgs" } : undefined,
        );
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
