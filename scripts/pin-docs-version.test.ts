import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchProblems, repin, stalePins } from './pin-docs-version.ts';

describe('repin', () => {
  it('sets every pinned version, in code and prose, to the new one', () => {
    const text = [
      'npx @deanbot/field-notes@1.0.1 serve --port 4747',
      'npm install --prefix <dir> --ignore-scripts @deanbot/field-notes@1.0.1',
      'Install `@deanbot/field-notes@0.9.0-rc.2`, or @deanbot/field-notes@1.0.1.',
    ].join('\n');
    expect(repin(text, '1.10.0')).toBe(
      [
        'npx @deanbot/field-notes@1.10.0 serve --port 4747',
        'npm install --prefix <dir> --ignore-scripts @deanbot/field-notes@1.10.0',
        'Install `@deanbot/field-notes@1.10.0`, or @deanbot/field-notes@1.10.0.',
      ].join('\n'),
    );
  });

  it('leaves subpaths, the placeholder and other packages alone', () => {
    const text = [
      "import { fieldNotes } from '@deanbot/field-notes/vite';",
      'npx @deanbot/field-notes@<version> serve',
      'npx @other/field-notes@1.0.1 serve',
    ].join('\n');
    expect(repin(text, '2.0.0')).toBe(text);
  });
});

describe('stalePins', () => {
  it('finds a pin to any other version, a tag or nothing', () => {
    const text = [
      'npx @deanbot/field-notes@1.0.0 serve',
      'npx @deanbot/field-notes@latest serve',
      'npx @deanbot/field-notes@ serve',
      'npx @deanbot/field-notes@1.0.1 serve',
      'see `@deanbot/field-notes@<version>`, or @deanbot/field-notes@1.0.1.',
    ].join('\n');
    expect(stalePins(text, '1.0.1')).toEqual([
      '@deanbot/field-notes@1.0.0',
      '@deanbot/field-notes@latest',
      '@deanbot/field-notes@',
    ]);
  });
});

describe('fetchProblems', () => {
  it('accepts the installed bin through npx --no, and the pinned package', () => {
    for (const line of [
      'npx --no field-notes list --json',
      'npx --no field-notes',
      'npx --no --quiet field-notes tail',
      'npx --no -- field-notes --help',
      'npx @deanbot/field-notes@1.0.1 serve',
      'pnpm dlx @deanbot/field-notes@1.0.1 serve',
      'field-notes list',
      '<dir>/node_modules/.bin/field-notes serve',
      'npm install --save-dev --save-exact @deanbot/field-notes@1.0.1',
      'npm exec --no -- field-notes list',
      'npm x --no -- field-notes list',
      'npm exec @deanbot/field-notes@1.0.1 -- serve',
      'npm exec --package=@deanbot/field-notes@1.0.1 -- field-notes serve',
      'pnpx @deanbot/field-notes@1.0.1 serve',
      'npm install -g @deanbot/field-notes@1.0.1',
      'pnpm add -D @deanbot/field-notes@1.0.1',
      'yarn add --dev @deanbot/field-notes@1.0.1',
      'bun add -d @deanbot/field-notes@1.0.1',
      'pnpm install --frozen-lockfile',
      "import { fieldNotes } from '@deanbot/field-notes/vite';",
    ]) {
      expect(fetchProblems(line), line).toEqual([]);
    }
  });

  it('refuses the bare bin through anything that may download it', () => {
    for (const line of [
      'npx field-notes list',
      'npx --yes field-notes list',
      'npx --node-options=x field-notes list',
      'bunx field-notes list',
      'pnpm dlx field-notes list',
      'yarn dlx field-notes list',
      'run `npx field-notes tail` first',
      'npm exec field-notes -- list',
      'npm x field-notes -- list',
      'pnpx field-notes list',
      // npx and npm exec install without asking when there's no terminal.
      'npx --no --yes field-notes list',
      'npx -y --no field-notes list',
      'npm exec --no --yes -- field-notes list',
      'npm exec --package=@deanbot/field-notes -- field-notes serve',
    ]) {
      expect(fetchProblems(line), line).toHaveLength(1);
    }
  });

  it('refuses an option npx would take as its own', () => {
    // `npx --no field-notes --version` prints npm's version, not the CLI's.
    expect(fetchProblems('npx --no field-notes --version')).toEqual([
      'npx takes `--version` as its own: write `npx --no -- field-notes`',
    ]);
  });

  it('refuses the scoped package without a version', () => {
    for (const line of [
      'npx @deanbot/field-notes serve',
      'npx --yes @deanbot/field-notes serve',
      'npx @deanbot/field-notes@ serve',
      'bunx @deanbot/field-notes',
      'pnpx @deanbot/field-notes serve',
      'npm exec @deanbot/field-notes -- serve',
    ]) {
      expect(fetchProblems(line), line).toHaveLength(1);
    }
  });

  it('refuses an install of the package without a version', () => {
    for (const line of [
      'npm install --save-dev @deanbot/field-notes',
      'npm install -g @deanbot/field-notes',
      'npm i @deanbot/field-notes@',
      'npm install --prefix <dir> --ignore-scripts @deanbot/field-notes',
      'pnpm add -D @deanbot/field-notes',
      'yarn add @deanbot/field-notes',
      'bun add @deanbot/field-notes',
    ]) {
      expect(fetchProblems(line), line).toHaveLength(1);
    }
  });
});

describe('as a script', () => {
  let root: string | undefined;
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("rewrites the docs' pins to the package's version, and nothing else", async () => {
    // Real path: the script runs only when argv[1] is its own path.
    root = await realpath(await mkdtemp(join(tmpdir(), 'pin-docs-')));
    await mkdir(join(root, 'scripts'));
    await cp(
      join(import.meta.dirname, 'pin-docs-version.ts'),
      join(root, 'scripts/pin-docs-version.ts'),
    );
    await mkdir(join(root, 'packages/field-notes'), { recursive: true });
    await writeFile(join(root, 'packages/field-notes/package.json'), '{ "version": "1.2.0" }');
    for (const dir of ['docs/recipes', 'examples/app', '.changeset', 'spec']) {
      await mkdir(join(root, dir), { recursive: true });
    }
    const old = 'npx @deanbot/field-notes@1.0.1 serve\n';
    await writeFile(join(root, 'README.md'), old);
    await writeFile(join(root, 'docs/recipes/a.md'), old);
    await writeFile(join(root, 'examples/app/README.md'), old);
    await writeFile(join(root, 'CONTRIBUTING.md'), 'nothing pinned\n');
    for (const file of ['PLAN.md', 'spec/SPEC.md', '.changeset/README.md']) {
      await writeFile(join(root, file), '');
    }
    await writeFile(join(root, 'docs/recipes/a.txt'), old);

    await promisify(execFile)(process.execPath, [join(root, 'scripts/pin-docs-version.ts')]);

    const now = 'npx @deanbot/field-notes@1.2.0 serve\n';
    expect(await readFile(join(root, 'README.md'), 'utf8')).toBe(now);
    expect(await readFile(join(root, 'docs/recipes/a.md'), 'utf8')).toBe(now);
    expect(await readFile(join(root, 'examples/app/README.md'), 'utf8')).toBe(now);
    expect(await readFile(join(root, 'CONTRIBUTING.md'), 'utf8')).toBe('nothing pinned\n');
    expect(await readFile(join(root, 'docs/recipes/a.txt'), 'utf8')).toBe(old);
  });
});
