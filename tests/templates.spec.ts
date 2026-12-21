import { exec } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import ejs from "ejs";
import { createServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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

// TypeScript 型チェック対象と実行コマンド
const TYPECHECK_COMMANDS: Partial<Record<TemplateName, string>> = {
  react: "pnpm -C template-projects/react exec tsc -b",
  "react-ciderjs": "pnpm -C template-projects/react-ciderjs exec tsc -b",
  vue: "pnpm -C template-projects/vue exec vue-tsc -b",
  "vue-ciderjs": "pnpm -C template-projects/vue-ciderjs exec vue-tsc -b",
  "server-ts": "pnpm -C template-projects/server-ts exec tsc",
  "server-ciderjs": "pnpm -C template-projects/server-ciderjs exec tsc",
  webhook: "pnpm -C template-projects/webhook exec tsc",
  automation: "pnpm -C template-projects/automation exec tsc",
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

      const claspJsonPath = path.resolve(templateDir, ".clasp.json");
      try {
        const claspContent = await fs.readFile(claspJsonPath, "utf-8");
        const parsedClasp = JSON.parse(claspContent);
        expect(parsedClasp).toHaveProperty("scriptId");
      } catch (err: unknown) {
        // clasp.json が存在しないテンプレートの場合はスキップ
        const error = err as NodeJS.ErrnoException;
        if (error.code !== "ENOENT") {
          throw err;
        }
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
        } else {
          expect(files).toContain("app.js");
        }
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
      try {
        await fs.access(path.resolve(distTemplatesDir, "common"));
      } catch {
        await execAsync("pnpm run generate", EXEC_OPTIONS);
      }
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
  });
});
