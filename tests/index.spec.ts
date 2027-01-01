import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { spawn } from 'node:child_process';
import type { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { confirm, select } from '@inquirer/prompts';
import { consola } from 'consola';
import ejs from 'ejs';
import { glob } from 'glob';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  generateProject,
  OperationCancelledError,
  ProjectExistsError,
} from '../src/index';
import { DEFAULT_CLASP_CONFIG, runCommand } from '../src/utils/runtime';

// Mock all dependencies
vi.mock('node:child_process');
vi.mock('node:fs/promises');
vi.mock('@inquirer/prompts');
vi.mock('consola');
vi.mock('ejs');
vi.mock('glob');

// Helper to create a mock process
const createMockProcess = (): ChildProcessWithoutNullStreams & EventEmitter => {
  const mockProcess = new (require('events')
    .EventEmitter)() as ChildProcessWithoutNullStreams & EventEmitter;
  mockProcess.stdout = new (require('stream').Readable)();
  mockProcess.stderr = new (require('stream').Readable)();
  mockProcess.stdout._read = () => {};
  mockProcess.stderr._read = () => {};
  return mockProcess;
};

describe('runCommand', () => {
  let mockProcess: ChildProcessWithoutNullStreams & EventEmitter;

  beforeEach(() => {
    mockProcess = createMockProcess();
    vi.mocked(spawn).mockReturnValue(mockProcess);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should execute a command without capturing output (shell: false for non-shim commands)', async () => {
    const promise = runCommand('ls', ['-la'], '/fake/dir');
    mockProcess.emit('close', 0);
    await expect(promise).resolves.toBe('');
    expect(spawn).toHaveBeenCalledWith('ls', ['-la'], {
      cwd: '/fake/dir',
      stdio: 'inherit',
      shell: false,
    });
  });

  it('should execute a command and capture output', async () => {
    const promise = runCommand('echo', ['hello'], '/fake/dir', true);
    mockProcess.stdout.emit('data', 'hello ');
    mockProcess.emit('close', 0);
    await expect(promise).resolves.toBe('hello');
    expect(spawn).toHaveBeenCalledWith('echo', ['hello'], {
      cwd: '/fake/dir',
      stdio: 'pipe',
      shell: false,
    });
  });

  it('should enable shell only on Windows for package manager .cmd shims', async () => {
    const promise = runCommand('pnpm', ['install'], '/fake/dir');
    mockProcess.emit('close', 0);
    await expect(promise).resolves.toBe('');
    expect(spawn).toHaveBeenCalledWith('pnpm', ['install'], {
      cwd: '/fake/dir',
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
  });

  it('should reject on non-zero exit code', async () => {
    const promise = runCommand('error-command', [], '/fake/dir', true);
    mockProcess.stderr.emit('data', 'Something went wrong');
    mockProcess.emit('close', 1);
    await expect(promise).rejects.toThrow(
      'Command failed with exit code 1:\nSomething went wrong',
    );
  });

  it('should reject on non-zero exit code without stderr', async () => {
    const promise = runCommand('error-command', [], '/fake/dir', false);
    mockProcess.emit('close', 1);
    await expect(promise).rejects.toThrow('Command failed with exit code 1');
  });

  it('should reject on spawn error', async () => {
    const error = new Error('Spawn error');
    const promise = runCommand('any-command', [], '/fake/dir');
    mockProcess.emit('error', error);
    await expect(promise).rejects.toThrow(error);
  });
});

describe('generateProject', () => {
  const projectOptions = {
    projectName: 'test-project',
    packageManager: 'pnpm' as const,
    templateType: 'react' as const,
    clasp: 'skip' as const,
    claspProjectId: undefined,
    install: false,
  };

  beforeEach(() => {
    // Default mocks for a successful run
    vi.mocked(fs.access).mockRejectedValue(new Error('ENOENT')); // File doesn't exist
    vi.mocked(fs.mkdir).mockResolvedValue(undefined);
    vi.mocked(fs.mkdtemp).mockResolvedValue('/tmp/gasbombe-clasp-mock');
    vi.mocked(fs.rm).mockResolvedValue(undefined);
    vi.mocked(fs.readFile).mockImplementation(async (filePath) => {
      if (typeof filePath === 'string' && filePath.endsWith('catalog.json')) {
        return JSON.stringify({ '@biomejs/biome': '^2.3.6' });
      }
      return 'template content';
    });
    vi.mocked(fs.writeFile).mockResolvedValue(undefined);
    vi.mocked(fs.copyFile).mockResolvedValue(undefined);
    vi.mocked(glob).mockResolvedValue(['file1.js.ejs', 'file2.css.ejs']);
    vi.mocked(ejs.render).mockReturnValue('rendered content');
    vi.spyOn(process, 'exit').mockImplementation((() => {}) as (
      code?: string | number | null,
    ) => never);

    // Default mock for spawn: all commands succeed
    vi.mocked(spawn).mockImplementation(() => {
      const mockProcess = createMockProcess();
      process.nextTick(() => mockProcess.emit('close', 0));
      return mockProcess;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks(); // Use restoreAllMocks for spies
    vi.clearAllMocks();
  });

  it('should throw ProjectExistsError if project directory already exists', async () => {
    vi.mocked(fs.access).mockResolvedValue(undefined); // File exists

    await expect(generateProject(projectOptions)).rejects.toThrow(
      ProjectExistsError,
    );
    expect(process.exit).not.toHaveBeenCalled();
  });

  it('should throw OperationCancelledError when non-empty "." confirmation is declined', async () => {
    vi.mocked(fs.readdir).mockResolvedValue(['file.txt'] as any);
    vi.mocked(confirm).mockResolvedValue(false);

    await expect(
      generateProject({ ...projectOptions, projectName: '.' }),
    ).rejects.toThrow(OperationCancelledError);
    expect(process.exit).not.toHaveBeenCalled();
  });

  it('should validate projectName, templateType, packageManager, and clasp at runtime', async () => {
    await expect(
      generateProject({ ...projectOptions, projectName: '../escape' }),
    ).rejects.toThrow('Invalid project name');
    await expect(
      generateProject({
        ...projectOptions,
        templateType: 'invalid-template' as any,
      }),
    ).rejects.toThrow('Invalid project template');
    await expect(
      generateProject({
        ...projectOptions,
        packageManager: 'bun' as any,
      }),
    ).rejects.toThrow('Invalid package manager');
    await expect(
      generateProject({
        ...projectOptions,
        clasp: 'unknown' as any,
      }),
    ).rejects.toThrow('Invalid clasp option');
  });

  it('should allow "." as projectName and succeed when confirmed', async () => {
    vi.mocked(fs.readdir).mockResolvedValue(['file.txt'] as any);
    vi.mocked(confirm).mockResolvedValue(true);

    await generateProject({ ...projectOptions, projectName: '.' });

    expect(consola.warn).toHaveBeenCalledWith(
      expect.stringContaining('Current directory is not empty.'),
    );
    expect(confirm).toHaveBeenCalled();
    expect(fs.mkdir).toHaveBeenCalledWith(process.cwd(), { recursive: true });
    expect(ejs.render).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        projectName: path.basename(process.cwd()).toLowerCase(),
      }),
    );
    expect(consola.info).toHaveBeenCalledWith(
      expect.stringContaining("Generating project files from template"),
    );
  });

  it('should warn and confirm when "." contains only dotfiles such as .git', async () => {
    vi.mocked(fs.readdir).mockResolvedValue(['.git'] as any);
    vi.mocked(confirm).mockResolvedValue(true);

    await generateProject({ ...projectOptions, projectName: '.' });

    expect(consola.warn).toHaveBeenCalledWith(
      expect.stringContaining('Current directory is not empty.'),
    );
    expect(confirm).toHaveBeenCalled();
  });

  it('should abort without writing files when confirmation prompt is interrupted', async () => {
    vi.mocked(fs.readdir).mockResolvedValue(['.gitignore'] as any);
    vi.mocked(confirm).mockRejectedValue(
      new Error('User force closed the prompt'),
    );

    await expect(
      generateProject({ ...projectOptions, projectName: '.' }),
    ).rejects.toThrow('User force closed the prompt');

    expect(fs.mkdir).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('should preserve existing clasp and env config files without overwriting', async () => {
    const existingFiles = [
      '.clasp-dev.json',
      '.clasp-prod.json',
      '.clasp.json',
      '.env.dev',
      '.env.prod',
      '.env',
    ];
    vi.mocked(fs.readdir).mockResolvedValue(existingFiles as any);
    vi.mocked(confirm).mockResolvedValue(true);
    vi.mocked(glob).mockResolvedValue([
      ...existingFiles.map((name) => `${name}.ejs`),
      'package.json.ejs',
    ]);
    vi.mocked(fs.access).mockImplementation(async (p) => {
      if (
        typeof p === 'string' &&
        existingFiles.some((name) => p.endsWith(path.sep + name))
      ) {
        return undefined;
      }
      throw new Error('ENOENT');
    });

    await generateProject({ ...projectOptions, projectName: '.' });

    const writtenPaths = vi
      .mocked(fs.writeFile)
      .mock.calls.map((call) => String(call[0]));
    for (const name of existingFiles) {
      expect(writtenPaths).not.toContain(path.join(process.cwd(), name));
    }
    expect(writtenPaths).toContain(path.join(process.cwd(), 'package.json'));
  });

  it('should skip git initialization when .git directory already exists', async () => {
    vi.mocked(fs.readdir).mockResolvedValue(['.git'] as any);
    vi.mocked(confirm).mockResolvedValue(true);
    vi.mocked(fs.access).mockImplementation(async (p) => {
      if (typeof p === 'string' && p.endsWith(`${path.sep}.git`)) {
        return undefined;
      }
      throw new Error('ENOENT');
    });

    await generateProject({ ...projectOptions, projectName: '.', git: true });

    const gitCalls = vi
      .mocked(spawn)
      .mock.calls.filter((call) => call[0] === 'git');
    expect(gitCalls.length).toBe(0);
    expect(consola.info).toHaveBeenCalledWith(
      'Existing Git repository detected. Skipping Git initialization.',
    );
  });

  it('should support nested relative project paths and normalize basename for package name', async () => {
    const nestedPath = 'apps/My_Gas-Bot';
    const expectedOutputDir = path.resolve(process.cwd(), nestedPath);

    await generateProject({ ...projectOptions, projectName: nestedPath });

    expect(fs.mkdir).toHaveBeenCalledWith(expectedOutputDir, {
      recursive: true,
    });
    expect(ejs.render).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        projectName: 'my_gas-bot',
      }),
    );
    expect(consola.log).toHaveBeenCalledWith(`  cd ${nestedPath}`);
  });

  it('should create project files from templates', async () => {
    const outputDir = path.resolve(process.cwd(), projectOptions.projectName);
    await generateProject(projectOptions);

    expect(fs.mkdir).toHaveBeenCalledWith(outputDir, { recursive: true });
    expect(fs.readFile).toHaveBeenCalledTimes(5); // 2 files * 2 dirs + catalog.json
    expect(ejs.render).toHaveBeenCalledTimes(4);
    expect(ejs.render).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        projectName: projectOptions.projectName,
        templateType: projectOptions.templateType,
        packageManager: projectOptions.packageManager,
      }),
    );
    expect(fs.writeFile).toHaveBeenCalledTimes(4);


    expect(consola.start).toHaveBeenCalledWith(
      expect.stringContaining('Creating a new Project'),
    );
    expect(consola.info).toHaveBeenCalledWith(
      expect.stringContaining('Generating project files'),
    );
  });

  it('should initialize git repository', async () => {
    await generateProject(projectOptions);
    const outputDir = path.resolve(process.cwd(), projectOptions.projectName);

    const spawnOptions = expect.objectContaining({ cwd: outputDir });
    expect(spawn).toHaveBeenCalledWith('git', ['init'], spawnOptions);
    expect(spawn).toHaveBeenCalledWith('git', ['add', '-A'], spawnOptions);
    expect(spawn).toHaveBeenCalledWith(
      'git',
      ['commit', '-m', 'Initial commit from gasbombe'],
      spawnOptions,
    );
    expect(consola.success).toHaveBeenCalledWith(
      'Git repository initialized successfully.',
    );
  });

  it('should skip git initialization when git is false', async () => {
    await generateProject({ ...projectOptions, git: false });

    const spawnCalls = vi.mocked(spawn).mock.calls;
    const gitCalls = spawnCalls.filter((call) => call[0] === 'git');
    expect(gitCalls.length).toBe(0);
  });

  it('should handle git initialization failure', async () => {
    vi.mocked(spawn).mockImplementation((command) => {
      const mockProcess = createMockProcess();
      if (command === 'git') {
        process.nextTick(() => mockProcess.emit('close', 1));
      } else {
        process.nextTick(() => mockProcess.emit('close', 0));
      }
      return mockProcess;
    });

    await generateProject(projectOptions);

    expect(consola.fail).toHaveBeenCalledWith(
      'Failed to initialize Git repository. Please do it manually.',
    );
  });

  it('should install dependencies when install is true', async () => {
    const outputDir = path.resolve(process.cwd(), projectOptions.projectName);
    await generateProject({ ...projectOptions, install: true });

    expect(consola.start).toHaveBeenCalledWith(
      'Installing dependencies with pnpm...', 
    );
    expect(spawn).toHaveBeenCalledWith(
      'pnpm',
      ['install'],
      expect.objectContaining({ cwd: outputDir }),
    );
    expect(consola.success).toHaveBeenCalledWith(
      'Dependencies installed successfully.',
    );
  });

  it('should handle dependency installation failure', async () => {
    vi.mocked(spawn).mockImplementation((command) => {
      const mockProcess = createMockProcess();
      if (command === 'pnpm') {
        process.nextTick(() => mockProcess.emit('close', 1));
      } else {
        process.nextTick(() => mockProcess.emit('close', 0));
      }
      return mockProcess;
    });

    await generateProject({ ...projectOptions, install: true });

    expect(consola.fail).toHaveBeenCalledWith(
      'Failed to install dependencies. Please do it manually.',
    );
  });

  describe('handleClaspSetup integration', () => {
    const outputDir = path.resolve(process.cwd(), projectOptions.projectName);

    it('should skip clasp setup', async () => {
      await generateProject({ ...projectOptions, clasp: 'skip' });

      const spawnCalls = vi.mocked(spawn).mock.calls;
      const claspCalls = spawnCalls.filter((call) => {
        return call[1]?.includes('@google/clasp');
      });

      expect(claspCalls.length).toBe(0);
    });

    it('should handle clasp login failure', async () => {
      vi.mocked(spawn).mockImplementation((_cmd, args) => {
        const mockProcess = createMockProcess();
        if (args?.includes('status')) {
          process.nextTick(() => mockProcess.emit('close', 1));
        } else {
          process.nextTick(() => mockProcess.emit('close', 0));
        }
        return mockProcess;
      });
      await generateProject({ ...projectOptions, clasp: 'create' });
      expect(consola.error).toHaveBeenCalledWith(
        expect.stringContaining('It seems you are not logged in to clasp.'),
      );
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify(DEFAULT_CLASP_CONFIG, null, 2),
        { encoding: 'utf-8' },
      );
      expect(consola.warn).toHaveBeenCalledWith(
        expect.stringContaining('Falling back to template .clasp-dev.json'),
      );
    });

    it('should create a new clasp project', async () => {
      const scriptId = 'fake-script-id-123';
      vi.mocked(spawn).mockImplementation((_cmd, args) => {
        const mockProcess = createMockProcess();
        process.nextTick(() => {
          if (args?.includes('create')) {
            mockProcess.stdout.emit(
              'data',
              `Created new script: https://script.google.com/d/${scriptId}/edit`,
            );
          }
          mockProcess.emit('close', 0);
        });
        return mockProcess;
      });

      await generateProject({ ...projectOptions, clasp: 'create' });

      expect(spawn).toHaveBeenCalledWith(
        'pnpm',
        ['dlx', '@google/clasp', 'create', '--title', 'test-project', '--type', 'standalone'],
        expect.objectContaining({ cwd: '/tmp/gasbombe-clasp-mock' }),
      );
      expect(fs.rm).toHaveBeenCalledWith('/tmp/gasbombe-clasp-mock', {
        recursive: true,
        force: true,
      });
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify({ scriptId }, null, 2),
        { encoding: 'utf-8' },
      );
      expect(consola.success).toHaveBeenCalledWith(
        expect.stringContaining('.clasp-dev.json created successfully'),
      );
    });

    it('should run clasp create in a temporary directory without touching existing .clasp.json', async () => {
      const newScriptId = 'new-script-id-123';
      vi.mocked(spawn).mockImplementation((_cmd, args) => {
        const mockProcess = createMockProcess();
        process.nextTick(() => {
          if (args?.includes('create')) {
            mockProcess.stdout.emit(
              'data',
              `Created new script: https://script.google.com/d/${newScriptId}/edit`,
            );
          }
          mockProcess.emit('close', 0);
        });
        return mockProcess;
      });

      await generateProject({ ...projectOptions, clasp: 'create' });

      expect(fs.unlink).not.toHaveBeenCalled();
      expect(fs.writeFile).not.toHaveBeenCalledWith(
        path.join(outputDir, '.clasp.json'),
        expect.anything(),
        expect.anything(),
      );
      expect(fs.rm).toHaveBeenCalledWith('/tmp/gasbombe-clasp-mock', {
        recursive: true,
        force: true,
      });
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify({ scriptId: newScriptId }, null, 2),
        { encoding: 'utf-8' },
      );
    });

    it('should handle failure when creating a new clasp project', async () => {
      vi.mocked(spawn).mockImplementation((_cmd, args) => {
        const mockProcess = createMockProcess();
        process.nextTick(() => {
          mockProcess.emit('close', args?.includes('create') ? 1 : 0);
        });
        return mockProcess;
      });

      await generateProject({ ...projectOptions, clasp: 'create' });
      expect(consola.error).toHaveBeenCalledWith(
        'Failed to create new Apps Script project.',
        expect.any(Error),
      );
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify(DEFAULT_CLASP_CONFIG, null, 2),
        { encoding: 'utf-8' },
      );
      expect(consola.warn).toHaveBeenCalledWith(
        expect.stringContaining('Falling back to template .clasp-dev.json'),
      );
    });

    it('should handle failure when parsing scriptId from clasp create output', async () => {
      vi.mocked(spawn).mockImplementation((_cmd, args) => {
        const mockProcess = createMockProcess();
        process.nextTick(() => {
          if (args?.includes('create')) {
            mockProcess.stdout.emit('data', 'some other output');
          }
          mockProcess.emit('close', 0);
        });
        return mockProcess;
      });

      await generateProject({ ...projectOptions, clasp: 'create' });
      expect(consola.error).toHaveBeenCalledWith(
        'Failed to create new Apps Script project.',
        new Error('Could not parse scriptId from clasp output.'),
      );
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify(DEFAULT_CLASP_CONFIG, null, 2),
        { encoding: 'utf-8' },
      );
      expect(consola.warn).toHaveBeenCalledWith(
        expect.stringContaining('Falling back to template .clasp-dev.json'),
      );
    });

    it('should select from a list of clasp projects', async () => {
      const scriptId = 'selected-script-id';
      vi.mocked(spawn).mockImplementation((_cmd, args) => {
        const mockProcess = createMockProcess();
        process.nextTick(() => {
          if (args?.includes('list')) {
            mockProcess.stdout.emit(
              'data',
              `Header\nProject 1 - https://script.google.com/d/id1/edit\nProject 2 - https://script.google.com/d/${scriptId}/edit`,
            );
          }
          mockProcess.emit('close', 0);
        });
        return mockProcess;
      });
      vi.mocked(select).mockResolvedValue(scriptId);

      await generateProject({ ...projectOptions, clasp: 'list' });

      expect(spawn).toHaveBeenCalledWith(
        'pnpm',
        ['dlx', '@google/clasp', 'list'],
        expect.objectContaining({ cwd: outputDir }),
      );
      expect(select).toHaveBeenCalled();
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify({ scriptId }, null, 2),
        { encoding: 'utf-8' },
      );
    });

    it('should warn if no projects found in list', async () => {
      vi.mocked(spawn).mockImplementation((_cmd, args) => {
        const mockProcess = createMockProcess();
        process.nextTick(() => {
          if (args?.includes('list')) {
            mockProcess.stdout.emit('data', 'Header\n');
          }
          mockProcess.emit('close', 0);
        });
        return mockProcess;
      });

      await generateProject({ ...projectOptions, clasp: 'list' });
      expect(consola.warn).toHaveBeenCalledWith(
        'No existing Apps Script projects found. Please create one first.',
      );
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify(DEFAULT_CLASP_CONFIG, null, 2),
        { encoding: 'utf-8' },
      );
      expect(consola.warn).toHaveBeenCalledWith(
        expect.stringContaining('Falling back to template .clasp-dev.json'),
      );
    });

    it('should handle failure when listing clasp projects', async () => {
      vi.mocked(spawn).mockImplementation((_cmd, args) => {
        const mockProcess = createMockProcess();
        process.nextTick(() => {
          mockProcess.emit('close', args?.includes('list') ? 1 : 0);
        });
        return mockProcess;
      });

      await generateProject({ ...projectOptions, clasp: 'list' });
      expect(consola.error).toHaveBeenCalledWith(
        'Failed to list Apps Script projects.',
        expect.any(Error),
      );
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify(DEFAULT_CLASP_CONFIG, null, 2),
        { encoding: 'utf-8' },
      );
      expect(consola.warn).toHaveBeenCalledWith(
        expect.stringContaining('Falling back to template .clasp-dev.json'),
      );
    });

    it('should preserve existing .clasp-dev.json configuration on fallback', async () => {
      const existingClaspJson = {
        rootDir: 'dist',
        parentId: ['folder-id-123'],
      };

      vi.mocked(fs.readFile).mockImplementation(async (p) => {
        if (typeof p === 'string' && p.endsWith('.clasp-dev.json')) {
          return JSON.stringify(existingClaspJson);
        }
        if (typeof p === 'string' && p.endsWith('catalog.json')) {
          return JSON.stringify({ '@biomejs/biome': '^2.0.0' });
        }
        return 'template content';
      });

      vi.mocked(spawn).mockImplementation((_cmd, args) => {
        const mockProcess = createMockProcess();
        process.nextTick(() => {
          mockProcess.emit('close', args?.includes('create') ? 1 : 0);
        });
        return mockProcess;
      });

      await generateProject({ ...projectOptions, clasp: 'create' });

      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify(
          {
            ...DEFAULT_CLASP_CONFIG,
            ...existingClaspJson,
            scriptId: '{{ input your script id of apps-script }}',
          },
          null,
          2,
        ),
        { encoding: 'utf-8' },
      );
    });

    it('should use input clasp project ID', async () => {
      const claspProjectId = 'input-script-id';
      await generateProject({ ...projectOptions, clasp: 'input', claspProjectId });

      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify({ scriptId: claspProjectId }, null, 2),
        { encoding: 'utf-8' },
      );
    });

    it('should update an existing .clasp-dev.json file', async () => {
      const existingClaspJson = { scriptId: 'old-id', rootDir: './dist' };
      const newScriptId = 'new-id';

      vi.mocked(fs.readFile).mockImplementation(async (p) => {
        if (typeof p === 'string' && p.endsWith('.clasp-dev.json')) {
          return JSON.stringify(existingClaspJson);
        }
        if (typeof p === 'string' && p.endsWith('catalog.json')) {
          return JSON.stringify({ '@biomejs/biome': '^2.0.0' });
        }
        return 'template content';
      });

      await generateProject({
        ...projectOptions,
        clasp: 'input',
        claspProjectId: newScriptId,
      });

      const expectedJson = { ...existingClaspJson, scriptId: newScriptId };
      expect(fs.writeFile).toHaveBeenCalledWith(
        path.join(outputDir, '.clasp-dev.json'),
        JSON.stringify(expectedJson, null, 2),
        { encoding: 'utf-8' },
      );
      expect(consola.success).toHaveBeenCalledWith(
        expect.stringContaining('.clasp-dev.json updated successfully'),
      );
    });
  });

  it('should show correct final message for server-ts', async () => {
    await generateProject({ ...projectOptions, templateType: 'server-ts' });
    const logCalls = vi.mocked(consola.log).mock.calls;
    const devCommandLog = logCalls.find((call) => call[0].includes("pnpm dev"));
    expect(devCommandLog).toBeUndefined();
    expect(consola.log).toHaveBeenCalledWith('...and write your GAS code!');
  });

  it('should show correct final message for server-js', async () => {
    await generateProject({ ...projectOptions, templateType: 'server-js' });
    const logCalls = vi.mocked(consola.log).mock.calls;
    const devCommandLog = logCalls.find((call) => call[0].includes("pnpm dev"));
    expect(devCommandLog).toBeUndefined();
    expect(consola.log).toHaveBeenCalledWith('...and write your GAS code!');
  });

  it('should show correct final message for webhook and pass ciderjs server flags', async () => {
    await generateProject({ ...projectOptions, templateType: 'webhook' });
    expect(ejs.render).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        templateType: 'webhook',
        isServerOnly: true,
        isCiderjs: true,
      }),
    );
    const logCalls = vi.mocked(consola.log).mock.calls;
    const devCommandLog = logCalls.find((call) => call[0].includes('pnpm dev'));
    expect(devCommandLog).toBeUndefined();
    expect(consola.log).toHaveBeenCalledWith('...and write your GAS code!');
  });

  it('should show correct final message for automation and pass ciderjs server flags', async () => {
    await generateProject({ ...projectOptions, templateType: 'automation' });
    expect(ejs.render).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        templateType: 'automation',
        isServerOnly: true,
        isCiderjs: true,
      }),
    );
    const logCalls = vi.mocked(consola.log).mock.calls;
    const devCommandLog = logCalls.find((call) => call[0].includes('pnpm dev'));
    expect(devCommandLog).toBeUndefined();
    expect(consola.log).toHaveBeenCalledWith('...and write your GAS code!');
  });

  it('should show correct final message for other templates', async () => {
    await generateProject({ ...projectOptions, templateType: 'react' });
    expect(consola.log).toHaveBeenCalledWith('  pnpm dev');
    expect(consola.log).toHaveBeenCalledWith('...and write your GAS code!');
  });

  it('should copy non-.ejs binary assets via fs.copyFile without ejs.render', async () => {
    vi.mocked(glob).mockResolvedValue(['file1.js.ejs', 'logo.png']);
    const outputDir = path.resolve(process.cwd(), projectOptions.projectName);

    await generateProject(projectOptions);

    expect(fs.copyFile).toHaveBeenCalledTimes(2);
    expect(fs.copyFile).toHaveBeenCalledWith(
      expect.stringContaining('logo.png'),
      path.join(outputDir, 'logo.png'),
    );
    expect(ejs.render).toHaveBeenCalledTimes(2);
  });

  describe('ciderjs/dgs on-demand skill installation', () => {
    const outputDir = path.resolve(process.cwd(), projectOptions.projectName);

    it('should install ciderjs/dgs when withDgs is true on a CiderJS template and set hasDgsSkill: true', async () => {
      await generateProject({
        ...projectOptions,
        templateType: 'server-ciderjs',
        withDgs: true,
      });

      expect(spawn).toHaveBeenCalledWith(
        'pnpm',
        [
          'dlx',
          'skills',
          'add',
          'ciderjs/dgs',
          '--skill',
          'dgs',
          '--agent',
          'codex',
          '--copy',
          '-y',
        ],
        expect.objectContaining({ cwd: outputDir }),
      );
      expect(ejs.render).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          isCiderjs: true,
          hasDgsSkill: true,
        }),
      );
    });

    it('should skip ciderjs/dgs when withDgs is false and set hasDgsSkill: false', async () => {
      await generateProject({
        ...projectOptions,
        templateType: 'server-ciderjs',
        withDgs: false,
      });

      const dgsCalls = vi
        .mocked(spawn)
        .mock.calls.filter((call) => call[1]?.includes('ciderjs/dgs'));
      expect(dgsCalls.length).toBe(0);
      expect(ejs.render).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          isCiderjs: true,
          hasDgsSkill: false,
        }),
      );
    });

    it('should not install ciderjs/dgs on non-CiderJS templates even when withDgs is true', async () => {
      await generateProject({
        ...projectOptions,
        templateType: 'react',
        withDgs: true,
      });

      const dgsCalls = vi
        .mocked(spawn)
        .mock.calls.filter((call) => call[1]?.includes('ciderjs/dgs'));
      expect(dgsCalls.length).toBe(0);
      expect(ejs.render).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          isCiderjs: false,
          hasDgsSkill: false,
        }),
      );
    });

    it('should soft-skip when ciderjs/dgs installation fails and set hasDgsSkill: false', async () => {
      vi.mocked(spawn).mockImplementation((_cmd, args) => {
        const mockProcess = createMockProcess();
        process.nextTick(() => {
          mockProcess.emit('close', args?.includes('ciderjs/dgs') ? 1 : 0);
        });
        return mockProcess;
      });

      await expect(
        generateProject({
          ...projectOptions,
          templateType: 'webhook',
          withDgs: true,
        }),
      ).resolves.toBeUndefined();

      expect(consola.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'pnpm dlx skills add ciderjs/dgs --skill dgs --agent codex --copy -y',
        ),
      );
      expect(ejs.render).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          isCiderjs: true,
          hasDgsSkill: false,
        }),
      );
    });
  });
});
