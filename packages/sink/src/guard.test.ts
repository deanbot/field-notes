import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isFileUnderDir, isUnderDir, namesOf } from './guard.ts';

let root: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'field-notes-guard-')));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('isUnderDir', () => {
  const under = (url: string, base?: string): boolean =>
    isUnderDir(url, [join(root, '.field-notes')], { roots: [root], base });

  it.each([
    '/.field-notes',
    '/.field-notes/',
    '/.field-notes/.gitignore',
    '/.field-notes/.token',
    '/.field-notes/items/01M8/note.md',
    '/.field-notes/items/01M8/screenshot.png',
    '/.field-notes/items/01M8/note.md?raw',
    '/.field-notes/items/01M8/note.md?import',
    '/.field-notes/items/01M8/note.md?url',
    '/.field-notes/items/01M8/note.md?import&raw',
    '/.field-notes/items/01M8/note.md#x',
    '/%2Efield-notes/.gitignore',
    '/%2efield-notes/items/01M8/note.md',
    '/.field-notes%2F.gitignore',
    '/./.field-notes/.gitignore',
    '//.field-notes/.gitignore',
    '/src/../.field-notes/.gitignore',
    '/src/%2E%2E/.field-notes/.gitignore',
    '//.field-notes//items//01M8//note.md',
    '/.field-notes/items/01M8/note.md/',
    'http://localhost:5173/.field-notes/.gitignore',
  ])('matches %s', (url) => {
    expect(under(url)).toBe(true);
  });

  it.each([
    '/',
    '/index.html',
    '/__field-notes',
    '/.field-notes-other/x',
    '/field-notes/x',
    '/src/.field-notes/x',
    '/src/main.ts?import',
    '/%E0%A4%A',
  ])('leaves %s alone', (url) => {
    expect(under(url)).toBe(false);
  });

  it('matches /@fs/ with the absolute path', () => {
    expect(under(`/@fs${root}/.field-notes/.gitignore`)).toBe(true);
    expect(under(`/@fs${root}/index.html`)).toBe(false);
  });

  it('matches /@id/ with the id from the root, or as an absolute path', () => {
    expect(under('/@id/.field-notes/items/01M8/note.md?import&raw')).toBe(true);
    expect(under('/@id/.field-notes/.gitignore?raw')).toBe(true);
    expect(under(`/@id${root}/.field-notes/items/01M8/note.md?import&raw`)).toBe(true);
    expect(under('/@id/src/../.field-notes/.gitignore')).toBe(true);
    expect(under(`/@id/@fs${root}/.field-notes/.gitignore`)).toBe(true);
    expect(under('/@id/src/main.ts')).toBe(false);
    expect(under('/@id/__x00__virtual')).toBe(false);
  });

  it('maps onto every root, such as a public folder', () => {
    const notes = join(root, 'public', 'notes');
    const served = { roots: [root, join(root, 'public')] };
    expect(isUnderDir('/notes/items/n0/note.md', [notes], served)).toBe(true);
    expect(isUnderDir('/public/notes/.gitignore', [notes], served)).toBe(true);
    expect(isUnderDir('/@id/notes/x?import&raw', [notes], served)).toBe(true);
    expect(isUnderDir('/pub.txt', [notes], served)).toBe(false);
  });

  it('strips the base before mapping', () => {
    expect(under('/app/.field-notes/.gitignore', '/app/')).toBe(true);
    expect(under(`/app/@fs${root}/.field-notes/x`, '/app/')).toBe(true);
    expect(under('/app/@id/.field-notes/x?import&raw', '/app/')).toBe(true);
    expect(under(`/app/@id${root}/.field-notes/x?import&raw`, '/app/')).toBe(true);
    expect(under('/app/index.html', '/app/')).toBe(false);
  });

  it.runIf(process.platform === 'darwin' || process.platform === 'win32')(
    'ignores case where the filesystem does',
    () => {
      expect(under('/.FIELD-NOTES/.gitignore')).toBe(true);
    },
  );

  it('matches a folder nested in the root, and no other folder', () => {
    const dirs = [join(root, 'src', 'notes')];
    expect(isUnderDir('/src/notes/x.md?raw', dirs, { roots: [root] })).toBe(true);
    expect(isUnderDir('/notes/x.md', dirs, { roots: [root] })).toBe(false);
  });

  it('matches nothing for a folder outside the root, except by an absolute path', () => {
    // A sibling of the root: `..` stops at `/`, as in a static server.
    const outside = join(dirname(root), 'elsewhere-notes');
    expect(isUnderDir('/elsewhere-notes/x', [outside], { roots: [root] })).toBe(false);
    expect(isUnderDir('/../elsewhere-notes/x', [outside], { roots: [root] })).toBe(false);
    expect(isUnderDir('/%2E%2E/elsewhere-notes/x', [outside], { roots: [root] })).toBe(false);
    expect(
      isUnderDir('/../../../../../../../elsewhere-notes/x', [outside], { roots: [root] }),
    ).toBe(false);
    expect(isUnderDir(`/@fs${outside}/x`, [outside], { roots: [root] })).toBe(true);
    expect(isUnderDir(`/@id${outside}/x`, [outside], { roots: [root] })).toBe(true);
  });
});

describe('isFileUnderDir', () => {
  it('matches the folder and paths under it, and nothing beside it', () => {
    const notes = join(root, '.field-notes');
    expect(isFileUnderDir(notes, [notes])).toBe(true);
    expect(isFileUnderDir(join(notes, 'items', 'n0', 'note.md'), [notes])).toBe(true);
    expect(isFileUnderDir(join(root, '.field-notes-other', 'x'), [notes])).toBe(false);
    expect(isFileUnderDir(join(notes, '..', 'src', 'x'), [notes])).toBe(false);
  });
});

describe('namesOf', () => {
  it('adds the path with symlinks followed', async () => {
    await mkdir(join(root, 'real'));
    await symlink(join(root, 'real'), join(root, 'link'));
    expect(namesOf(join(root, 'link'))).toEqual([join(root, 'link'), join(root, 'real')]);
    expect(namesOf(join(root, 'real'))).toEqual([join(root, 'real')]);
  });
});
