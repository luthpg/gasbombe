#!/usr/bin/env node
/**
 * Zero-dependency deterministic helper for the `dgs` Agent Skill.
 *
 * Subcommands:
 *   inspect
 *   versions <scriptId>
 *   upsert-manifest --appsscript <path> --symbol <userSymbol> --id <libraryId> --version <ver> [--dev]
 *   sync-globals --appsscript <path> --types-dir <dir>
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function exists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function stripJsonc(raw) {
  let out = '';
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
    } else if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
    } else {
      out += ch;
    }
  }
  if (inBlockComment) {
    throw new SyntaxError('Unterminated block comment');
  }

  let cleaned = '';
  inString = false;
  escaped = false;
  for (let i = 0; i < out.length; i += 1) {
    const ch = out[i];
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j])) {
        j += 1;
      }
      if (out[j] === '}' || out[j] === ']') {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

async function readJsonSafe(filePath, options = {}) {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(options.jsonc ? stripJsonc(raw) : raw);
  } catch {
    return null;
  }
}

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

async function cmdInspect(cwd) {
  const claspPath = path.join(cwd, '.clasp.json');
  const claspConfig = await readJsonSafe(claspPath);
  const rootDir = claspConfig?.rootDir ?? '.';

  const appsscriptCandidates = [
    path.join(cwd, rootDir, 'appsscript.json'),
    path.join(cwd, 'appsscript.json'),
  ];
  let appsscriptPath = null;
  let appsscriptConfig = null;
  for (const candidate of appsscriptCandidates) {
    if (await exists(candidate)) {
      appsscriptPath = path.relative(cwd, candidate) || 'appsscript.json';
      appsscriptConfig = await readJsonSafe(candidate);
      break;
    }
  }

  const entries = await fs.readdir(cwd);
  const tsconfigFiles = entries.filter(
    (name) => name === 'tsconfig.json' || /^tsconfig\..+\.json$/.test(name),
  );
  const tsconfigs = {};
  for (const file of tsconfigFiles) {
    const parsed = await readJsonSafe(path.join(cwd, file), { jsonc: true });
    tsconfigs[file] = parsed
      ? {
          include: parsed.include ?? null,
          exclude: parsed.exclude ?? null,
          types: parsed.compilerOptions?.types ?? null,
          typeRoots: parsed.compilerOptions?.typeRoots ?? null,
        }
      : { parseError: true };
  }

  const pkg = await readJsonSafe(path.join(cwd, 'package.json'));
  const allDeps = {
    ...(pkg?.dependencies ?? {}),
    ...(pkg?.devDependencies ?? {}),
  };
  const bundlers = ['vite', 'rolldown', 'rollup', 'esbuild', 'webpack'].filter(
    (b) => b in allDeps,
  );

  const claspIgnorePath = path.join(cwd, '.claspignore');
  const hasClaspIgnore = await exists(claspIgnorePath);
  let ignoresDts = false;
  if (hasClaspIgnore) {
    const content = await fs.readFile(claspIgnorePath, 'utf-8');
    ignoresDts = /\.d\.ts/m.test(content);
  }

  const result = {
    cwd,
    clasp: {
      found: Boolean(claspConfig),
      rootDir,
    },
    appsscript: {
      path: appsscriptPath,
      libraries: appsscriptConfig?.dependencies?.libraries ?? [],
    },
    tsconfigs,
    hasGasTypes: '@types/google-apps-script' in allDeps,
    bundlers,
    claspIgnore: {
      found: hasClaspIgnore,
      ignoresDts,
    },
  };

  console.log(JSON.stringify(result, null, 2));
}

async function cmdVersions(scriptId) {
  if (!scriptId) {
    console.error(JSON.stringify({ error: 'Missing required <scriptId>' }));
    process.exit(1);
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dgs-versions-'));
  const tmpClaspPath = path.join(tmpDir, '.clasp.json');
  try {
    await fs.writeFile(
      tmpClaspPath,
      JSON.stringify({ scriptId }, null, 2),
      'utf-8',
    );
    const { stdout } = await execFileAsync(
      'npx',
      ['--no-install', 'clasp', 'versions', '--project', tmpClaspPath],
      { timeout: 20000, shell: true },
    );
    const lines = stdout.match(/\d+\s+-\s+.+/g) ?? [];
    const versions = lines
      .map((line) => {
        const idx = line.indexOf(' - ');
        return {
          version: line.slice(0, idx).trim(),
          description: line.slice(idx + 3).trim(),
        };
      })
      .sort((a, b) => Number(a.version) - Number(b.version));

    const latest = versions.at(-1) ?? null;
    console.log(JSON.stringify({ scriptId, latest, versions }, null, 2));
  } catch (err) {
    console.log(
      JSON.stringify(
        {
          scriptId,
          error: err instanceof Error ? err.message : String(err),
          hint: 'Ensure @google/clasp is installed and logged in, or ask the user for the version number.',
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function cmdUpsertManifest(flags) {
  const { appsscript, symbol, id, version, dev } = flags;
  if (
    !isNonEmptyString(appsscript) ||
    !isNonEmptyString(symbol) ||
    !isNonEmptyString(id) ||
    !isNonEmptyString(version)
  ) {
    console.error(
      JSON.stringify({
        error:
          'Required flags: --appsscript <path> --symbol <userSymbol> --id <libraryId> --version <ver>',
      }),
    );
    process.exit(1);
  }

  const raw = await fs.readFile(appsscript, 'utf-8');
  const config = JSON.parse(raw);

  if (!config.dependencies) config.dependencies = {};
  if (!Array.isArray(config.dependencies.libraries)) {
    config.dependencies.libraries = [];
  }

  const libs = config.dependencies.libraries;
  const idx = libs.findIndex((item) => item.libraryId === id);

  const entry = {
    userSymbol: String(symbol),
    version: String(version),
    libraryId: String(id),
    ...(dev ? { developmentMode: true } : {}),
  };

  let action;
  if (idx >= 0) {
    const prev = { ...libs[idx] };
    delete prev.developmentMode;
    libs[idx] = {
      ...prev,
      ...entry,
      userSymbol: String(symbol),
      version: String(version),
    };
    action = 'updated';
  } else {
    libs.push(entry);
    action = 'added';
  }

  await fs.writeFile(
    appsscript,
    `${JSON.stringify(config, null, 2)}\n`,
    'utf-8',
  );
  console.log(JSON.stringify({ action, appsscript, entry }, null, 2));
}

async function scanTypeDefinitions(typesDir) {
  if (!(await exists(typesDir))) return [];
  const entries = await fs.readdir(typesDir);
  const dtsFiles = entries.filter(
    (name) => name.endsWith('.d.ts') && name !== 'globals.d.ts',
  );

  const definitions = [];
  for (const file of dtsFiles) {
    const content = await fs.readFile(path.join(typesDir, file), 'utf-8');
    const scriptIdMatch = content.match(/@scriptId\s+`?([A-Za-z0-9_-]+)`?/);
    const nsMatch = content.match(
      /namespace\s+Libraries\s*\{[\s\S]*?namespace\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\{/,
    );
    if (nsMatch) {
      definitions.push({
        file,
        scriptId: scriptIdMatch ? scriptIdMatch[1] : null,
        canonicalNamespace: nsMatch[1],
      });
    }
  }
  return definitions;
}

async function cmdSyncGlobals(flags) {
  const { appsscript } = flags;
  const typesDir = flags['types-dir'];
  if (!isNonEmptyString(appsscript) || !isNonEmptyString(typesDir)) {
    console.error(
      JSON.stringify({
        error: 'Required flags: --appsscript <path> --types-dir <dir>',
      }),
    );
    process.exit(1);
  }

  const config = await readJsonSafe(appsscript);
  if (!config) {
    console.error(JSON.stringify({ error: `Cannot read ${appsscript}` }));
    process.exit(1);
  }

  const libs = config.dependencies?.libraries ?? [];
  const definitions = await scanTypeDefinitions(typesDir);

  const bindings = [];
  const unmatched = [];

  for (const lib of libs) {
    const match =
      definitions.find((d) => d.scriptId && d.scriptId === lib.libraryId) ??
      definitions.find(
        (d) =>
          !d.scriptId &&
          d.canonicalNamespace.toLowerCase() ===
            String(lib.userSymbol).toLowerCase(),
      );

    if (match) {
      bindings.push({
        userSymbol: lib.userSymbol,
        canonicalNamespace: match.canonicalNamespace,
        sourceFile: match.file,
      });
    } else {
      unmatched.push({
        userSymbol: lib.userSymbol,
        libraryId: lib.libraryId,
      });
    }
  }

  const lines = [
    '// Auto-generated by dgs from appsscript.json — do not edit manually.',
    '// Each GAS library is exposed as a global namespace matching its `userSymbol`.',
    '',
    ...bindings.map(
      (b) =>
        `declare const ${b.userSymbol}: typeof GoogleAppsScript.Libraries.${b.canonicalNamespace};`,
    ),
    '',
  ];

  await fs.mkdir(typesDir, { recursive: true });
  const outPath = path.join(typesDir, 'globals.d.ts');
  await fs.writeFile(outPath, lines.join('\n'), 'utf-8');

  console.log(JSON.stringify({ outPath, bindings, unmatched }, null, 2));
}

async function main() {
  const [, , command, ...rest] = process.argv;
  const { flags, positional } = parseFlags(rest);

  switch (command) {
    case 'inspect':
      await cmdInspect(process.cwd());
      break;
    case 'versions':
      await cmdVersions(positional[0]);
      break;
    case 'upsert-manifest':
      await cmdUpsertManifest(flags);
      break;
    case 'sync-globals':
      await cmdSyncGlobals(flags);
      break;
    default:
      console.error(
        'Usage: dgs-helper.mjs <inspect|versions|upsert-manifest|sync-globals> [options]',
      );
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
