import { exec } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import ejs from "ejs";
import { createServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyAndRenameFilesRecursively } from "../scripts/copyTemplates";

const execAsync = promisify(exec);

// 全テンプレート一覧
const TEMPLATES = [
  "html-js",
  "react",
  "react-ciderjs",
  "vue",
  "vue-ciderjs",
  "server-js",
  "server-ts",
  "server-ciderjs",
  "webhook",
  "automation",
  "sheet-db",
] as const;

type TemplateName = (typeof TEMPLATES)[number];

// フロントエンド（Vite 開発サーバーあり）
const FRONTEND_TEMPLATES: ReadonlySet<TemplateName> = new Set([
  "html-js",
  "react",
  "react-ciderjs",
  "sheet-db",
  "vue",
  "vue-ciderjs",
]);

// CiderJS エコシステムテンプレート
const CIDERJS_TEMPLATES: ReadonlySet<TemplateName> = new Set([
  "server-ciderjs",
  "webhook",
  "automation",
  "sheet-db",
  "react-ciderjs",
  "vue-ciderjs",
]);

// TypeScript 型チェック対象と実行コマンド
const TYPECHECK_COMMANDS: Partial<Record<TemplateName, string>> = {
  react: "pnpm -C template-projects/react exec tsc -b",
  "react-ciderjs": "pnpm -C template-projects/react-ciderjs exec tsc -b",
  vue: "pnpm -C template-projects/vue exec vue-tsc -b",
  "vue-ciderjs": "pnpm -C template-projects/vue-ciderjs exec vue-tsc -b",
  "server-ts": "pnpm -C template-projects/server-ts exec tsc -b",
  "server-ciderjs": "pnpm -C template-projects/server-ciderjs exec tsc -b",
  webhook: "pnpm -C template-projects/webhook exec tsc -b",
  automation: "pnpm -C template-projects/automation exec tsc -b",
  "sheet-db": "pnpm -C template-projects/sheet-db exec tsc -b",
};

const ROOT_DIR = path.resolve(__dirname, "..");
const TEMPLATES_DIR = path.resolve(ROOT_DIR, "template-projects");

// 子プロセスの実行オプション（タイムアウト60秒でハングを防止）
const EXEC_OPTIONS = {
  cwd: ROOT_DIR,
  timeout: 60_000,
};

/**
 * テンプレートディレクトリ配下の成果物（dist, generated）を安全に削除するヘルパー
 */
async function cleanupDist(templateName: string): Promise<void> {
  const distPath = path.resolve(TEMPLATES_DIR, templateName, "dist");
  await fs.rm(distPath, { recursive: true, force: true });
}

async function cleanupTemplateArtifacts(templateName: string): Promise<void> {
  await cleanupDist(templateName);
  if (
    templateName === "react-ciderjs" ||
    templateName === "vue-ciderjs" ||
    templateName === "sheet-db"
  ) {
    const generatedDir = path.resolve(
      TEMPLATES_DIR,
      templateName,
      "src",
      "generated",
    );
    const clientTsFile = path.resolve(
      TEMPLATES_DIR,
      templateName,
      "types",
      "appsscript",
      "client.ts",
    );
    await fs.rm(generatedDir, { recursive: true, force: true });
    await fs.rm(clientTsFile, { force: true });
  }
}

describe("テンプレートプロジェクト検証テストスイート", { timeout: 120_000 }, () => {
  beforeAll(async () => {
    // テスト開始前に残骸があればクリーンアップ
    for (const template of TEMPLATES) {
      await cleanupTemplateArtifacts(template);
    }
  });

  afterAll(async () => {
    // テスト終了後に生成された成果物を確実にクリーンアップ
    for (const template of TEMPLATES) {
      await cleanupTemplateArtifacts(template);
    }
  });

  describe.each(TEMPLATES)("テンプレート: %s", (templateName) => {
    const templateDir = path.resolve(TEMPLATES_DIR, templateName);

    it("設定ファイル（package.json, clasp等）が正しく構文エラーがないこと", async () => {
      const packageJsonPath = path.resolve(templateDir, "package.json");
      const packageJsonContent = await fs.readFile(packageJsonPath, "utf-8");
      const parsedPackageJson = JSON.parse(packageJsonContent);

      expect(parsedPackageJson).toHaveProperty("name");
      expect(parsedPackageJson).toHaveProperty("scripts");
      expect(parsedPackageJson.scripts).toHaveProperty("build");
      expect(parsedPackageJson.scripts).toHaveProperty("check");
      expect(parsedPackageJson.scripts).toHaveProperty("test");
      expect(parsedPackageJson.scripts).toHaveProperty("push");
      expect(parsedPackageJson.scripts).toHaveProperty("push:dev");
      expect(parsedPackageJson.scripts).toHaveProperty("push:prod");
      expect(parsedPackageJson.scripts).toHaveProperty("deploy");
      expect(parsedPackageJson.scripts).toHaveProperty("deploy:dev");
      expect(parsedPackageJson.scripts).toHaveProperty("deploy:prod");
      expect(parsedPackageJson.scripts).toHaveProperty("update");
      expect(parsedPackageJson.scripts).toHaveProperty("update:dev");
      expect(parsedPackageJson.scripts).toHaveProperty("update:prod");

      if (FRONTEND_TEMPLATES.has(templateName)) {
        expect(parsedPackageJson.scripts).toHaveProperty("preview:web");
        expect(parsedPackageJson.scripts).toHaveProperty("preview:web:dev");
        expect(parsedPackageJson.scripts).toHaveProperty("preview:web:prod");
      }

      if (CIDERJS_TEMPLATES.has(templateName)) {
        expect(parsedPackageJson.devDependencies).toHaveProperty(
          "@ciderjs/gasalarm",
        );
      } else {
        expect(parsedPackageJson.devDependencies).not.toHaveProperty(
          "@ciderjs/gasalarm",
        );
      }
    });

    it("記法・構文チェック（Biome check）にパスすること", async () => {
      const { stdout, stderr } = await execAsync(
        `pnpm -C template-projects/${templateName} run check`,
        EXEC_OPTIONS,
      );
      // Biome check が正常に終了（エラーなし）
      expect(stderr).not.toContain("error");
    });

    it("ビルド（build）が成功し、成果物が出力された後、クリーンアップされること", async () => {
      try {
        await execAsync(
          `pnpm -C template-projects/${templateName} run build`,
          EXEC_OPTIONS,
        );

        const distDir = path.resolve(templateDir, "dist");
        const files = await fs.readdir(distDir);
        expect(files.length).toBeGreaterThan(0);

        if (FRONTEND_TEMPLATES.has(templateName)) {
          expect(files).toContain("index.html");
        }
        expect(files).toContain("app.js");

        const appJs = await fs.readFile(
          path.resolve(distDir, "app.js"),
          "utf-8",
        );
        expect(appJs).not.toMatch(/\bexport\s*\{/);
      } finally {
        // テスト終了時に成果物 dist を確実に削除（後続の型チェック用に生成物は維持）
        await cleanupDist(templateName);
      }
    });

    if (TYPECHECK_COMMANDS[templateName]) {
      it("TypeScript 型チェックにパスすること", async () => {
        const typecheckCmd = TYPECHECK_COMMANDS[templateName];
        expect(typecheckCmd).toBeDefined();
        if (typecheckCmd !== undefined) {
          const { stderr } = await execAsync(typecheckCmd, EXEC_OPTIONS);
          expect(stderr).not.toContain("error TS");
        }
      });
    }

    if (FRONTEND_TEMPLATES.has(templateName)) {
      it("Vite 開発サーバーが正常に起動し、HTTPリクエストに応答できること", async () => {
        const server = await createServer({
          root: templateDir,
          server: {
            port: 0, // OSが空きポートを自動選択
          },
          logLevel: "silent",
        });

        try {
          await server.listen();
          const address = server.httpServer?.address();
          expect(address).toBeDefined();

          const port =
            typeof address === "object" && address !== null
              ? address.port
              : server.config.server.port;

          const response = await fetch(`http://localhost:${port}/`);
          expect(response.status).toBe(200);

          const html = await response.text();
          expect(html.toLowerCase()).toContain("<!doctype html");
        } finally {
          await server.close();
        }
      });
    }

    it("プロジェクト内単体テスト（vitest）にパスすること", async () => {
      const { stderr } = await execAsync(
        `pnpm -C template-projects/${templateName} run test`,
        EXEC_OPTIONS,
      );
      expect(stderr).not.toContain("FAIL");
    });
  });

  describe("テンプレート固有の .agents ルール・スキル配置検証", () => {
    const distTemplatesDir = path.resolve(ROOT_DIR, "dist", "templates");

    beforeAll(async () => {
      await execAsync("pnpm run generate", EXEC_OPTIONS);
    });

    it("webhook テンプレートに固有ルール・スキルが配置され EJS が正常に展開されること", async () => {
      const webhookRule = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "webhook",
          ".agents",
          "rules",
          "webhook-architecture.md.ejs",
        ),
        "utf-8",
      );
      const webhookSkill = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "webhook",
          ".agents",
          "skills",
          "gas-add-webhook-handler",
          "SKILL.md.ejs",
        ),
        "utf-8",
      );
      const agentsGuide = await fs.readFile(
        path.resolve(distTemplatesDir, "common", ".agents", "AGENTS.md.ejs"),
        "utf-8",
      );

      const ejsData = {
        projectName: "my-webhook-bot",
        templateType: "webhook",
        packageManager: "pnpm",
        biomeVersion: "2.6.4",
        isServerOnly: true,
        isCiderjs: true,
      };

      expect(ejs.render(webhookRule, ejsData)).toContain(
        "webhook-architecture",
      );
      expect(ejs.render(webhookSkill, ejsData)).toContain(
        "gas-add-webhook-handler",
      );
      const renderedGuide = ejs.render(agentsGuide, ejsData);
      expect(renderedGuide).toContain("(rules/webhook-architecture.md)");
      expect(renderedGuide).toContain(
        "(skills/gas-add-webhook-handler/SKILL.md)",
      );
      expect(renderedGuide).toContain("@ciderjs/vitest-plugin-gas-mock");
    });

    it("automation テンプレートに固有ルール・スキルが配置され EJS が正常に展開されること", async () => {
      const automationRule = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "automation",
          ".agents",
          "rules",
          "automation-architecture.md.ejs",
        ),
        "utf-8",
      );
      const automationSkill = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "automation",
          ".agents",
          "skills",
          "gas-add-automation-job",
          "SKILL.md.ejs",
        ),
        "utf-8",
      );
      const agentsGuide = await fs.readFile(
        path.resolve(distTemplatesDir, "common", ".agents", "AGENTS.md.ejs"),
        "utf-8",
      );

      const ejsData = {
        projectName: "my-automation",
        templateType: "automation",
        packageManager: "pnpm",
        biomeVersion: "2.6.4",
        isServerOnly: true,
        isCiderjs: true,
      };

      expect(ejs.render(automationRule, ejsData)).toContain(
        "automation-architecture",
      );
      expect(ejs.render(automationSkill, ejsData)).toContain(
        "gas-add-automation-job",
      );
      const renderedGuide = ejs.render(agentsGuide, ejsData);
      expect(renderedGuide).toContain("(rules/automation-architecture.md)");
      expect(renderedGuide).toContain(
        "(skills/gas-add-automation-job/SKILL.md)",
      );
      expect(renderedGuide).toContain("@ciderjs/clasp-auth");
    });

    it("sheet-db テンプレートに固有ルール・スキルが配置され EJS が正常に展開されること", async () => {
      const sheetDbRule = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "sheet-db",
          ".agents",
          "rules",
          "sheet-db-architecture.md.ejs",
        ),
        "utf-8",
      );
      const addColSkill = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "sheet-db",
          ".agents",
          "skills",
          "sheet-db-add-column",
          "SKILL.md.ejs",
        ),
        "utf-8",
      );
      const addMasterSkill = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "sheet-db",
          ".agents",
          "skills",
          "sheet-db-add-master",
          "SKILL.md.ejs",
        ),
        "utf-8",
      );
      const addRuleSkill = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "sheet-db",
          ".agents",
          "skills",
          "sheet-db-add-rule",
          "SKILL.md.ejs",
        ),
        "utf-8",
      );
      const addAuthSkill = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "sheet-db",
          ".agents",
          "skills",
          "sheet-db-add-auth",
          "SKILL.md.ejs",
        ),
        "utf-8",
      );
      const agentsGuide = await fs.readFile(
        path.resolve(distTemplatesDir, "common", ".agents", "AGENTS.md.ejs"),
        "utf-8",
      );

      const ejsData = {
        projectName: "my-sheet-db",
        templateType: "sheet-db",
        packageManager: "pnpm",
        biomeVersion: "2.6.11",
        isServerOnly: false,
        isCiderjs: true,
      };

      expect(ejs.render(sheetDbRule, ejsData)).toContain("スタンドアロン GAS");
      expect(ejs.render(addColSkill, ejsData)).toContain("parseAssetRow");
      expect(ejs.render(addMasterSkill, ejsData)).toContain(
        "syncDataValidationsUnlocked",
      );
      expect(ejs.render(addRuleSkill, ejsData)).toContain("validateOperations");
      const renderedAuthSkill = ejs.render(addAuthSkill, ejsData);
      expect(renderedAuthSkill).toContain("GroupsApp.getGroupByEmail");
      expect(renderedAuthSkill).toContain("oauthScopes");
      const renderedGuide = ejs.render(agentsGuide, ejsData);
      expect(renderedGuide).toContain("(rules/sheet-db-architecture.md)");
      expect(renderedGuide).toContain("(skills/sheet-db-add-auth/SKILL.md)");
      expect(renderedGuide).toContain("スタンドアロン GAS");
    });

    it("gasnuki-types.md は CiderJS SPA テンプレートのみに配布され、server-only / 非 CiderJS テンプレートには含まれないこと", async () => {
      const gasnukiTemplates = ["react-ciderjs", "vue-ciderjs", "sheet-db"];
      const nonGasnukiTemplates = [
        "server-ciderjs",
        "webhook",
        "automation",
        "server-ts",
        "server-js",
        "react",
        "vue",
        "html-js",
      ];

      for (const name of gasnukiTemplates) {
        const rulePath = path.resolve(
          distTemplatesDir,
          name,
          ".agents",
          "rules",
          "gasnuki-types.md.ejs",
        );
        const content = await fs.readFile(rulePath, "utf-8");
        expect(content).toContain("pnpm exec gasnuki --check --strict");
      }

      for (const name of nonGasnukiTemplates) {
        const rulePath = path.resolve(
          distTemplatesDir,
          name,
          ".agents",
          "rules",
          "gasnuki-types.md.ejs",
        );
        await expect(fs.access(rulePath)).rejects.toThrow();
      }
    });

    it("gas-constraints.md の EJS 展開で空の見出し（##）が残らないこと", async () => {
      const gasConstraintsEjs = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "common",
          ".agents",
          "rules",
          "gas-constraints.md.ejs",
        ),
        "utf-8",
      );
      for (const isCiderjs of [false, true]) {
        const rendered = ejs.render(gasConstraintsEjs, {
          isCiderjs,
          isServerOnly: false,
        });
        expect(rendered).not.toMatch(/^##\s*$/m);
      }
    });

    it("全 TypeScript テンプレートで tsconfig.gas.json が分離され DOM と GAS 型定義が混在しないこと", async () => {
      const fullStackTsTemplates = [
        "react",
        "react-ciderjs",
        "vue",
        "vue-ciderjs",
        "sheet-db",
      ];
      const serverTsTemplates = [
        "server-ts",
        "server-ciderjs",
        "automation",
        "webhook",
      ];

      for (const name of [...fullStackTsTemplates, ...serverTsTemplates]) {
        const rootConfig = JSON.parse(
          await fs.readFile(
            path.resolve(TEMPLATES_DIR, name, "tsconfig.json"),
            "utf-8",
          ),
        );
        const refPaths = (
          rootConfig.references as Array<{ path: string }>
        ).map((r) => r.path);
        expect(refPaths).toContain("./tsconfig.gas.json");
        expect(refPaths).toContain("./tsconfig.node.json");

        const gasConfigRaw = await fs.readFile(
          path.resolve(TEMPLATES_DIR, name, "tsconfig.gas.json"),
          "utf-8",
        );
        const gasConfig = JSON.parse(
          gasConfigRaw.replace(/\/\*[\s\S]*?\*\//g, ""),
        );
        expect(gasConfig.compilerOptions.lib).not.toContain("DOM");
        expect(gasConfig.compilerOptions.types).toEqual(["google-apps-script"]);
      }

      for (const name of fullStackTsTemplates) {
        const appConfigRaw = await fs.readFile(
          path.resolve(TEMPLATES_DIR, name, "tsconfig.app.json"),
          "utf-8",
        );
        const appConfig = JSON.parse(
          appConfigRaw.replace(/\/\*[\s\S]*?\*\//g, ""),
        );
        expect(appConfig.compilerOptions.types).not.toContain(
          "google-apps-script",
        );
        expect(appConfig.compilerOptions.types).not.toContain(
          "@types/google-apps-script",
        );
      }
    });

    it("tsconfig-and-types.md は server-js を除くテンプレートのみに配布され、AGENTS.md と合わせてテンプレート別に出し分けられること", async () => {
      const tsconfigTemplates = TEMPLATES.filter((t) => t !== "server-js");

      // common と server-js には tsconfig-and-types.md を配布しない
      for (const excluded of ["common", "server-js"]) {
        const excludedPath = path.resolve(
          distTemplatesDir,
          excluded,
          ".agents",
          "rules",
          "tsconfig-and-types.md.ejs",
        );
        await expect(fs.access(excludedPath)).rejects.toThrow();
      }

      // tsconfig を持つ 10 テンプレートには配布される
      for (const name of tsconfigTemplates) {
        const rulePath = path.resolve(
          distTemplatesDir,
          name,
          ".agents",
          "rules",
          "tsconfig-and-types.md.ejs",
        );
        await expect(fs.access(rulePath)).resolves.toBeUndefined();
      }

      const agentsEjs = await fs.readFile(
        path.resolve(distTemplatesDir, "common", ".agents", "AGENTS.md.ejs"),
        "utf-8",
      );
      const claudeEjs = await fs.readFile(
        path.resolve(distTemplatesDir, "common", "CLAUDE.md.ejs"),
        "utf-8",
      );
      const codexEjs = await fs.readFile(
        path.resolve(distTemplatesDir, "common", "CODEX.md.ejs"),
        "utf-8",
      );
      const geminiEjs = await fs.readFile(
        path.resolve(distTemplatesDir, "common", "GEMINI.md.ejs"),
        "utf-8",
      );

      // server-js: tsconfig.gas.json も tsconfig-and-types.md リンクも出力しない
      const serverJsData = {
        projectName: "my-server-js",
        templateType: "server-js",
        isServerOnly: true,
        isCiderjs: false,
      };
      for (const tpl of [agentsEjs, claudeEjs, codexEjs, geminiEjs]) {
        const rendered = ejs.render(tpl, serverJsData);
        expect(rendered).not.toContain("tsconfig.gas.json");
        expect(rendered).not.toContain("tsconfig-and-types.md");
      }

      // html-js: 単一 tsconfig.json を案内し tsconfig.gas.json は出力しない
      const htmlJsData = {
        projectName: "my-html-js",
        templateType: "html-js",
        isServerOnly: false,
        isCiderjs: false,
      };
      const htmlJsRule = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "html-js",
          ".agents",
          "rules",
          "tsconfig-and-types.md.ejs",
        ),
        "utf-8",
      );
      for (const rendered of [
        ejs.render(agentsEjs, htmlJsData),
        ejs.render(htmlJsRule, htmlJsData),
      ]) {
        expect(rendered).toContain("tsconfig.json");
        expect(rendered).not.toContain("tsconfig.gas.json");
      }

      // サーバー専用 TS: tsconfig.gas.json / tsconfig.node.json のみ案内し tsconfig.app.json は出力しない
      const serverTsData = {
        projectName: "my-server-ts",
        templateType: "server-ts",
        isServerOnly: true,
        isCiderjs: false,
      };
      const serverTsRule = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "server-ts",
          ".agents",
          "rules",
          "tsconfig-and-types.md.ejs",
        ),
        "utf-8",
      );
      for (const rendered of [
        ejs.render(agentsEjs, serverTsData),
        ejs.render(serverTsRule, serverTsData),
      ]) {
        expect(rendered).toContain("tsconfig.gas.json");
        expect(rendered).toContain("tsconfig.node.json");
        expect(rendered).not.toContain("tsconfig.app.json");
      }

      // フルスタック TS: 3 設定すべてを案内する
      const reactCiderData = {
        projectName: "my-react-ciderjs",
        templateType: "react-ciderjs",
        isServerOnly: false,
        isCiderjs: true,
      };
      const reactCiderRule = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "react-ciderjs",
          ".agents",
          "rules",
          "tsconfig-and-types.md.ejs",
        ),
        "utf-8",
      );
      for (const rendered of [
        ejs.render(agentsEjs, reactCiderData),
        ejs.render(reactCiderRule, reactCiderData),
      ]) {
        expect(rendered).toContain("tsconfig.gas.json");
        expect(rendered).toContain("tsconfig.app.json");
        expect(rendered).toContain("tsconfig.node.json");
      }
    });

    it("common テンプレートに 2 環境用の .clasp-*.json と .env.* が配置され EJS が展開されること", async () => {
      for (const env of ["dev", "prod"] as const) {
        const claspEjs = await fs.readFile(
          path.resolve(distTemplatesDir, "common", `.clasp-${env}.json.ejs`),
          "utf-8",
        );
        const parsedClasp = JSON.parse(ejs.render(claspEjs, {}));
        expect(parsedClasp).toHaveProperty("scriptId");
        expect(parsedClasp).toHaveProperty("rootDir", "dist");

        const envEjs = await fs.readFile(
          path.resolve(distTemplatesDir, "common", `.env.${env}.ejs`),
          "utf-8",
        );
        expect(ejs.render(envEjs, {})).toContain("GAS_DEPLOYMENT_ID=");
      }
    });

    it("展開後の biome.json（@ciderjs/gasalarm 組み込み）が全 11 テンプレートでエラーなく実行できること", async () => {
      const biomeTemplate = await fs.readFile(
        path.resolve(distTemplatesDir, "common", "biome.json.ejs"),
        "utf-8",
      );
      const gasConstraintsTemplate = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "common",
          ".agents",
          "rules",
          "gas-constraints.md.ejs",
        ),
        "utf-8",
      );
      const codingStyleTemplate = await fs.readFile(
        path.resolve(
          distTemplatesDir,
          "common",
          ".agents",
          "rules",
          "coding-style.md.ejs",
        ),
        "utf-8",
      );
      for (const templateName of TEMPLATES) {
        const isServerOnly = !FRONTEND_TEMPLATES.has(templateName);
        const isCiderjs = CIDERJS_TEMPLATES.has(templateName);
        const ejsData = {
          projectName: `test-${templateName}`,
          templateType: templateName,
          packageManager: "pnpm",
          biomeVersion: "2.6.12",
          isServerOnly,
          isCiderjs,
        };

        const renderedBiome = ejs.render(biomeTemplate, ejsData);
        const parsedBiome = JSON.parse(renderedBiome) as {
          plugins?: Array<{ path: string; includes?: string[] }>;
        };
        if (isCiderjs) {
          if (isServerOnly) {
            expect(parsedBiome.plugins).toEqual([
              {
                path: "@ciderjs/gasalarm/presets/recommended",
                includes: ["src/**"],
              },
            ]);
          } else {
            expect(parsedBiome.plugins).toEqual([
              {
                path: "@ciderjs/gasalarm/presets/recommended",
                includes: ["server/**", "shared/**"],
              },
              {
                path: "@ciderjs/gasalarm/presets/client",
                includes: ["src/**"],
              },
            ]);
          }
          expect(ejs.render(gasConstraintsTemplate, ejsData)).toContain(
            "@ciderjs/gasalarm",
          );
          expect(ejs.render(codingStyleTemplate, ejsData)).toContain(
            "@ciderjs/gasalarm",
          );
        } else {
          expect(parsedBiome.plugins).toBeUndefined();
          expect(ejs.render(gasConstraintsTemplate, ejsData)).not.toContain(
            "@ciderjs/gasalarm",
          );
          expect(ejs.render(codingStyleTemplate, ejsData)).not.toContain(
            "@ciderjs/gasalarm",
          );
        }

        const templateDir = path.resolve(TEMPLATES_DIR, templateName);
        const tempConfigPath = path.join(
          templateDir,
          ".biome.gasalarm-verify.json",
        );
        await fs.writeFile(tempConfigPath, renderedBiome, "utf-8");
        try {
          const { stderr } = await execAsync(
            `pnpm -C template-projects/${templateName} exec biome check --config-path "${tempConfigPath}"`,
            EXEC_OPTIONS,
          );
          expect(stderr).not.toContain("Error(s) during loading of plugins");
        } finally {
          await fs.rm(tempConfigPath, { force: true });
        }
      }
    });

    it("旧 scripts/update-deployment.mjs が廃止され、全テンプレートの package.json が dlxCommand 経由で gasbombe deploy/update を呼ぶこと", async () => {
      const legacyScript = path.resolve(
        distTemplatesDir,
        "common",
        "scripts",
        "update-deployment.mjs.ejs",
      );
      await expect(fs.access(legacyScript)).rejects.toThrow();

      for (const templateName of TEMPLATES) {
        const pkgEjs = await fs.readFile(
          path.resolve(distTemplatesDir, templateName, "package.json.ejs"),
          "utf-8",
        );
        for (const dlxCommand of ["pnpm dlx", "npx --yes", "yarn dlx"]) {
          const rendered = JSON.parse(
            ejs.render(pkgEjs, {
              projectName: `test-${templateName}`,
              dlxCommand,
            }),
          ) as { scripts: Record<string, string> };

          expect(rendered.scripts["deploy:dev"]).toBe(
            `${dlxCommand} @ciderjs/gasbombe deploy dev`,
          );
          expect(rendered.scripts["deploy:prod"]).toBe(
            `${dlxCommand} @ciderjs/gasbombe deploy prod`,
          );
          expect(rendered.scripts["update:dev"]).toBe(
            `${dlxCommand} @ciderjs/gasbombe update dev`,
          );
          expect(rendered.scripts["update:prod"]).toBe(
            `${dlxCommand} @ciderjs/gasbombe update prod`,
          );
        }
      }
    });

    it("AGENTS.md が hasDgsSkill の真偽で dgs スキル参照と手動導入案内に分岐すること", async () => {
      const agentsGuide = await fs.readFile(
        path.resolve(distTemplatesDir, "common", ".agents", "AGENTS.md.ejs"),
        "utf-8",
      );

      const baseData = {
        projectName: "my-cider-app",
        templateType: "server-ciderjs",
        packageManager: "pnpm",
        dlxCommand: "pnpm dlx",
        biomeVersion: "2.6.12",
        isServerOnly: true,
        isCiderjs: true,
      };

      const withDgs = ejs.render(agentsGuide, { ...baseData, hasDgsSkill: true });
      expect(withDgs).toContain("[skills/dgs/SKILL.md](skills/dgs/SKILL.md)");
      expect(withDgs).not.toContain("skills add ciderjs/dgs");

      const withoutDgs = ejs.render(agentsGuide, {
        ...baseData,
        hasDgsSkill: false,
      });
      expect(withoutDgs).not.toContain("[skills/dgs/SKILL.md](skills/dgs/SKILL.md)");
      expect(withoutDgs).toContain(
        "pnpm dlx skills add ciderjs/dgs --skill dgs --agent codex --copy -y",
      );
    });

    it("copyAndRenameFilesRecursively が一時生成物を除外し、バイナリ資産に .ejs を付与せずコピーすること", async () => {
      const tmpRoot = await fs.mkdtemp(
        path.join(os.tmpdir(), "gasbombe-copy-test-"),
      );
      try {
        const srcDir = path.join(tmpRoot, "template-projects");
        const outDir = path.join(tmpRoot, "dist-templates");
        const tplDir = path.join(srcDir, "react-ciderjs");

        await fs.mkdir(path.join(tplDir, "src", "generated"), { recursive: true });
        await fs.mkdir(path.join(tplDir, "types", "appsscript"), {
          recursive: true,
        });
        await fs.mkdir(path.join(tplDir, "public"), { recursive: true });

        await fs.writeFile(
          path.join(tplDir, "src", "generated", "routeTree.gen.ts"),
          "// generated",
          "utf-8",
        );
        await fs.writeFile(
          path.join(tplDir, "types", "appsscript", "client.ts"),
          "// generated client",
          "utf-8",
        );
        await fs.writeFile(
          path.join(tplDir, "src", "index.ts"),
          "export const ok = true;",
          "utf-8",
        );
        const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
        await fs.writeFile(path.join(tplDir, "public", "icon.png"), fakePng);

        await copyAndRenameFilesRecursively(srcDir, outDir, {}, true);

        await expect(
          fs.access(path.join(outDir, "react-ciderjs", "src", "generated")),
        ).rejects.toThrow();
        await expect(
          fs.access(
            path.join(
              outDir,
              "react-ciderjs",
              "types",
              "appsscript",
              "client.ts.ejs",
            ),
          ),
        ).rejects.toThrow();
        await expect(
          fs.access(path.join(outDir, "react-ciderjs", "src", "index.ts.ejs")),
        ).resolves.toBeUndefined();
        await expect(
          fs.access(path.join(outDir, "react-ciderjs", "public", "icon.png.ejs")),
        ).rejects.toThrow();
        const copiedPng = await fs.readFile(
          path.join(outDir, "react-ciderjs", "public", "icon.png"),
        );
        expect(Buffer.compare(copiedPng, fakePng)).toBe(0);
      } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true });
      }
    });
  });
});
