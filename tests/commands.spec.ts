import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runDeployCommand } from "../src/commands/deploy";
import { runEnvCommand } from "../src/commands/env";
import { runUpdateCommand } from "../src/commands/update";
import {
  isPlaceholderScriptId,
  parseDeploymentId,
  readClaspJson,
  resolveClaspCommand,
  writeClaspJson,
} from "../src/utils/clasp";
import {
  assertValidEnv,
  isValidDeploymentId,
  loadDeploymentId,
  readEnvValue,
  upsertEnvValue,
  writeEnvValue,
} from "../src/utils/envFile";
import {
  detectPackageManagerFromUserAgent,
  resolveDlxCommand,
} from "../src/utils/packageManager";

describe("packageManager utils", () => {
  it("npm_config_user_agent からパッケージマネージャを自動検出できること", () => {
    expect(
      detectPackageManagerFromUserAgent("pnpm/12.30.1 npm/? node/v24.0.0"),
    ).toBe("pnpm");
    expect(
      detectPackageManagerFromUserAgent("yarn/4.5.0 npm/? node/v24.0.0"),
    ).toBe("yarn");
    expect(
      detectPackageManagerFromUserAgent("npm/11.0.0 node/v24.0.0"),
    ).toBe("npm");
    expect(detectPackageManagerFromUserAgent("")).toBe("npm");
  });

  it("パッケージマネージャに応じた dlx コマンドを解決し、Yarn v1 は npx --yes にフォールバックすること", () => {
    expect(resolveDlxCommand("pnpm")).toBe("pnpm dlx");
    expect(resolveDlxCommand("npm")).toBe("npx --yes");
    expect(resolveDlxCommand("yarn", "yarn/4.5.0 npm/? node/v24.0.0")).toBe(
      "yarn dlx",
    );
    expect(resolveDlxCommand("yarn", "yarn/1.22.22 npm/? node/v22.0.0")).toBe(
      "npx --yes",
    );
    // npx 経由で --pkg yarn を選んだ場合はインストール済み yarn バージョンを判定する
    expect(
      resolveDlxCommand("yarn", "npm/11.0.0 node/v24.0.0", () => "1.22.22"),
    ).toBe("npx --yes");
    expect(
      resolveDlxCommand("yarn", "npm/11.0.0 node/v24.0.0", () => "4.6.0"),
    ).toBe("yarn dlx");
    expect(
      resolveDlxCommand("yarn", "npm/11.0.0 node/v24.0.0", () => null),
    ).toBe("npx --yes");
  });
});

describe("envFile utils", () => {
  it("コメント・空行・他キーを保持したまま対象キーを安全に更新・追記できること", () => {
    const initial = [
      "# dev env",
      "FOO=bar",
      "GAS_DEPLOYMENT_ID=",
      "BAZ=qux",
      "",
    ].join("\n");

    const updated = upsertEnvValue(initial, "GAS_DEPLOYMENT_ID", "AKfycb123");
    expect(updated).toBe(
      ["# dev env", "FOO=bar", "GAS_DEPLOYMENT_ID=AKfycb123", "BAZ=qux", ""].join(
        "\n",
      ),
    );
    expect(readEnvValue(updated, "GAS_DEPLOYMENT_ID")).toBe("AKfycb123");
    expect(readEnvValue(updated, "FOO")).toBe("bar");

    const appended = upsertEnvValue("# header\nFOO=bar\n", "GAS_DEPLOYMENT_ID", "AKfycb999");
    expect(appended).toBe("# header\nFOO=bar\nGAS_DEPLOYMENT_ID=AKfycb999\n");
  });

  it("不正な環境名と不正な Deployment ID を拒否すること", () => {
    expect(() => assertValidEnv("staging")).toThrow(
      'Invalid environment "staging"',
    );
    expect(() => assertValidEnv("dev")).not.toThrow();
    expect(() => assertValidEnv("prod")).not.toThrow();

    expect(isValidDeploymentId("AKfycb_abc-123")).toBe(true);
    expect(isValidDeploymentId("bad id; rm -rf")).toBe(false);
    expect(isValidDeploymentId("")).toBe(false);
  });

  it("export プレフィックス・インラインコメント・重複キー（後勝ち）を process.loadEnvFile() 互換で扱えること", () => {
    const content = [
      "GAS_DEPLOYMENT_ID=AKfycb_first # old",
      "export GAS_DEPLOYMENT_ID=AKfycb_second # production",
      'QUOTED_KEY="val_quoted" # comment',
      "",
    ].join("\n");

    expect(readEnvValue(content, "GAS_DEPLOYMENT_ID")).toBe("AKfycb_second");
    expect(readEnvValue(content, "QUOTED_KEY")).toBe("val_quoted");

    const updated = upsertEnvValue(content, "GAS_DEPLOYMENT_ID", "AKfycb_next");
    expect(updated).toBe(
      [
        "GAS_DEPLOYMENT_ID=AKfycb_first # old",
        "export GAS_DEPLOYMENT_ID=AKfycb_next # production",
        'QUOTED_KEY="val_quoted" # comment',
        "",
      ].join("\n"),
    );
    expect(readEnvValue(updated, "GAS_DEPLOYMENT_ID")).toBe("AKfycb_next");
  });

  it("複数行クォート値の内部行をキー定義として誤認・更新しないこと", () => {
    const content = [
      "GAS_DEPLOYMENT_ID=AKfycb_real",
      'BANNER="example:',
      "GAS_DEPLOYMENT_ID=AKfycb_example",
      '"',
      "",
    ].join("\n");

    expect(readEnvValue(content, "GAS_DEPLOYMENT_ID")).toBe("AKfycb_real");

    const updated = upsertEnvValue(content, "GAS_DEPLOYMENT_ID", "AKfycb_next");
    expect(updated).toBe(
      [
        "GAS_DEPLOYMENT_ID=AKfycb_next",
        'BANNER="example:',
        "GAS_DEPLOYMENT_ID=AKfycb_example",
        '"',
        "",
      ].join("\n"),
    );
    expect(readEnvValue(updated, "GAS_DEPLOYMENT_ID")).toBe("AKfycb_next");
  });

  it("末尾バックスラッシュを含む引用値と未閉鎖クォートを Node.js parseEnv 互換で扱い、LF/CRLF 双方で後続キーを保持すること", () => {
    for (const eol of ["\n", "\r\n"]) {
      // 末尾バックスラッシュ付き引用値の後に続くキーを正しく読み取れること
      const trailingBackslash = [
        'BANNER="C:\\temp\\"',
        "GAS_DEPLOYMENT_ID=AKfycb_real",
        "OTHER=keep",
        "",
      ].join(eol);
      expect(readEnvValue(trailingBackslash, "GAS_DEPLOYMENT_ID")).toBe(
        "AKfycb_real",
      );
      expect(readEnvValue(trailingBackslash, "OTHER")).toBe("keep");

      // EOF まで未閉鎖のクォートでも後続キーを削除せず単一行として更新すること
      const unclosed = [
        'GAS_DEPLOYMENT_ID="AKfycb_old',
        "OTHER=keep",
        "",
      ].join(eol);
      expect(readEnvValue(unclosed, "OTHER")).toBe("keep");
      const updated = upsertEnvValue(
        unclosed,
        "GAS_DEPLOYMENT_ID",
        "AKfycb_next",
      );
      expect(updated).toBe(
        ["GAS_DEPLOYMENT_ID=AKfycb_next", "OTHER=keep", ""].join(eol),
      );
    }
  });
});

describe("clasp utils", () => {
  it("clasp create-deployment の出力から Deployment ID を抽出できること", () => {
    expect(
      parseDeploymentId("Created version 1.\n- AKfycbx_12345-abc @1.\n"),
    ).toBe("AKfycbx_12345-abc");
    expect(
      parseDeploymentId("Created version 2.\n- AKfycbXYZ @2 - release v1"),
    ).toBe("AKfycbXYZ");
    expect(parseDeploymentId("No deployment here")).toBeNull();
  });

  it("プレースホルダー scriptId を検知できること", () => {
    expect(
      isPlaceholderScriptId("{{ input your script id of apps-script }}"),
    ).toBe(true);
    expect(isPlaceholderScriptId("")).toBe(true);
    expect(isPlaceholderScriptId(undefined)).toBe(true);
    expect(isPlaceholderScriptId("1AbCdEfGhIjKlMnOpQrStUvWxYz")).toBe(false);
  });

  it("Windows PATH 上の clasp.cmd シムから Node.js エントリポイントを直接解決できること", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gasbombe-clasp-win-"));
    try {
      const binDir = path.join(dir, "global-bin");
      const jsDir = path.join(binDir, "node_modules", "@google", "clasp", "build");
      await fs.mkdir(jsDir, { recursive: true });
      const jsEntry = path.join(jsDir, "index.js");
      await fs.writeFile(jsEntry, "// fake clasp entry\n", "utf-8");
      await fs.writeFile(
        path.join(binDir, "clasp.cmd"),
        '@ECHO off\r\n"%_prog%" "%dp0%\\node_modules\\@google\\clasp\\build\\index.js" %*\r\n',
        "utf-8",
      );

      const resolved = resolveClaspCommand(dir, {
        isWin: true,
        pathEnv: binDir,
      });
      expect(resolved).toEqual({
        command: process.execPath,
        prefixArgs: [jsEntry],
      });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("CLI subcommands (update / deploy / env)", () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gasbombe-cmd-test-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("update: 不正な環境名・未設定 ID・不正文字 ID を拒否し、正常時は clasp update-deployment を呼ぶこと", async () => {
    const dir = await makeTempDir();

    await expect(
      runUpdateCommand("staging", { cwd: dir, envVars: {} }),
    ).rejects.toThrow('Invalid environment "staging"');

    await expect(
      runUpdateCommand("prod", { cwd: dir, envVars: {} }),
    ).rejects.toThrow(".env.prod");

    await writeEnvValue(
      path.join(dir, ".env.dev"),
      "GAS_DEPLOYMENT_ID",
      "invalid id!",
    );
    await expect(
      runUpdateCommand("dev", { cwd: dir, envVars: {} }),
    ).rejects.toThrow("invalid characters");

    await writeEnvValue(
      path.join(dir, ".env.dev"),
      "GAS_DEPLOYMENT_ID",
      "AKfycb_valid_123",
    );
    const execMock = vi.fn().mockResolvedValue({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
    await runUpdateCommand("dev", {
      cwd: dir,
      description: "v1.0.0",
      envVars: {},
      execClaspFn: execMock,
    });

    expect(execMock).toHaveBeenCalledWith(
      [
        "-P",
        ".clasp-dev.json",
        "update-deployment",
        "AKfycb_valid_123",
        "-d",
        "v1.0.0",
      ],
      { cwd: dir, capture: false },
    );

    // 環境変数が .env.<env> より優先されること
    const fromProcessEnv = await loadDeploymentId(dir, "dev", {
      GAS_DEPLOYMENT_ID: "AKfycb_from_ci",
    });
    expect(fromProcessEnv).toBe("AKfycb_from_ci");
  });

  it("deploy: 新規 Deployment ID を .env.<env> に保存し、既存 ID がある場合は上書き保護すること", async () => {
    const dir = await makeTempDir();

    // .clasp-dev.json 未設定時はエラー
    await expect(
      runDeployCommand("dev", { cwd: dir, isTTY: false }),
    ).rejects.toThrow("does not have a valid scriptId");

    await writeClaspJson(path.join(dir, ".clasp-dev.json"), "1ValidScriptId123");

    const execMock = vi.fn().mockResolvedValue({
      stdout: "Created version 1.\n- AKfycb_new_deploy_001 @1.",
      stderr: "",
      exitCode: 0,
    });

    const first = await runDeployCommand("dev", {
      cwd: dir,
      isTTY: false,
      execClaspFn: execMock,
    });
    expect(first.deploymentId).toBe("AKfycb_new_deploy_001");
    const envContent = await fs.readFile(path.join(dir, ".env.dev"), "utf-8");
    expect(readEnvValue(envContent, "GAS_DEPLOYMENT_ID")).toBe(
      "AKfycb_new_deploy_001",
    );

    // 既存 ID あり + 非対話 + --force なし → 保護エラー
    await expect(
      runDeployCommand("dev", {
        cwd: dir,
        isTTY: false,
        execClaspFn: execMock,
      }),
    ).rejects.toThrow("GAS_DEPLOYMENT_ID is already set");

    // 既存 ID あり + 対話でキャンセル → 中断して既存保持
    const aborted = await runDeployCommand("dev", {
      cwd: dir,
      isTTY: true,
      confirmFn: async () => false,
      execClaspFn: execMock,
    });
    expect(aborted.aborted).toBe(true);

    // --force 指定で上書き成功
    execMock.mockResolvedValueOnce({
      stdout: "Created version 2.\n- AKfycb_forced_002 @2.",
      stderr: "",
      exitCode: 0,
    });
    const forced = await runDeployCommand("dev", {
      cwd: dir,
      isTTY: false,
      force: true,
      execClaspFn: execMock,
    });
    expect(forced.deploymentId).toBe("AKfycb_forced_002");
  });

  it("env: scriptId / deploymentId を設定し、オプション指定時は GitHub Secrets を登録できること", async () => {
    const dir = await makeTempDir();
    const setSecretMock = vi.fn().mockResolvedValue(undefined);

    const res = await runEnvCommand("prod", {
      cwd: dir,
      scriptId: "1ProdScriptId999",
      deploymentId: "AKfycb_prod_001",
      githubSecrets: true,
      repo: "owner/repo",
      yes: true,
      isTTY: false,
      checkGhAuthFn: async () => ({ available: true, authenticated: true }),
      setGhSecretFn: setSecretMock,
    });

    expect(res).toEqual({
      env: "prod",
      scriptId: "1ProdScriptId999",
      deploymentId: "AKfycb_prod_001",
    });

    const claspJson = await readClaspJson(path.join(dir, ".clasp-prod.json"));
    expect(claspJson?.scriptId).toBe("1ProdScriptId999");
    expect(claspJson?.rootDir).toBe("dist");

    expect(setSecretMock).toHaveBeenCalledTimes(2);
    expect(setSecretMock).toHaveBeenNthCalledWith(
      1,
      "CLASP_JSON_PROD",
      expect.stringContaining("1ProdScriptId999"),
      { cwd: dir, repo: "owner/repo" },
    );
    expect(setSecretMock).toHaveBeenNthCalledWith(
      2,
      "GAS_DEPLOYMENT_ID_PROD",
      "AKfycb_prod_001",
      { cwd: dir, repo: "owner/repo" },
    );

    // 既存 deploymentId を --force なしで上書きしようとするとエラーになり、同時に指定した scriptId も書き込まれないこと
    await expect(
      runEnvCommand("prod", {
        cwd: dir,
        scriptId: "1ShouldNotBeWritten",
        deploymentId: "AKfycb_prod_002",
        githubSecrets: false,
        yes: true,
        isTTY: false,
      }),
    ).rejects.toThrow("Pass --force to overwrite");

    const unchangedClasp = await readClaspJson(
      path.join(dir, ".clasp-prod.json"),
    );
    expect(unchangedClasp?.scriptId).toBe("1ProdScriptId999");
  });

  it("env: CLASPRC_JSON の Secret 登録失敗をファイル読み込み警告として握りつぶさないこと", async () => {
    const dir = await makeTempDir();
    const clasprcPath = path.join(dir, ".clasprc.json");
    await fs.writeFile(clasprcPath, '{"tokens":{}}\n', "utf-8");

    const failingSetSecret = vi
      .fn()
      .mockRejectedValue(new Error("gh secret set CLASPRC_JSON failed"));

    await expect(
      runEnvCommand("dev", {
        cwd: dir,
        githubSecrets: true,
        includeClasprc: true,
        clasprcPath,
        yes: true,
        isTTY: false,
        checkGhAuthFn: async () => ({ available: true, authenticated: true }),
        setGhSecretFn: failingSetSecret,
      }),
    ).rejects.toThrow("gh secret set CLASPRC_JSON failed");
  });
});
