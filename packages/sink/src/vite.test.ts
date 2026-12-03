// The plugin on a real Vite dev server, and absent from production builds.
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Plugin, type ViteDevServer, build, createServer, resolveConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fieldNotes } from './vite.ts';

let root: string;
let server: ViteDevServer | undefined;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'field-notes-vite-'));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>app</title><p>app</p>');
});

afterEach(async () => {
  await server?.close();
  server = undefined;
  await rm(root, { recursive: true, force: true });
});

async function dev(options: Parameters<typeof fieldNotes>[0] = {}): Promise<string> {
  server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [fieldNotes(options)],
    server: { port: 0, host: '127.0.0.1' },
  });
  await server.listen();
  const address = server.httpServer?.address() as AddressInfo;
  return `http://localhost:${String(address.port)}`;
}

const note = { schema: 1, status: 'open', created: '2026-10-09T18:42:11.204Z', body: 'From Vite' };

describe('the Vite plugin', () => {
  it("is a Vite Plugin (its own structural type can't drift from Vite's)", () => {
    const plugin: Plugin = fieldNotes();
    expect(plugin).toMatchObject({ name: 'field-notes', apply: 'serve' });
  });

  it('takes notes at /__field-notes, with the token it hands to same-origin pages', async () => {
    const url = await dev();
    const res = await fetch(`${url}/__field-notes`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { token } = (await res.json()) as { token: string };
    expect(token).toBe((await readFile(join(root, '.field-notes', '.token'), 'utf8')).trim());
    const posted = await fetch(`${url}/__field-notes`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json', 'x-field-notes-token': token },
      body: JSON.stringify(note),
    });
    expect(posted.status).toBe(201);
    expect(await readdir(join(root, '.field-notes', 'items'))).toHaveLength(1);
    expect(await readFile(join(root, '.field-notes', '.gitignore'), 'utf8')).toBe('*\n');
    // Vite still serves the app.
    expect(await (await fetch(`${url}/`)).text()).toContain('<p>app</p>');
  });

  it('keeps the token from other sites', async () => {
    const url = await dev();
    for (const site of ['cross-site', 'same-site', 'none']) {
      const res = await fetch(`${url}/__field-notes`, { headers: { 'sec-fetch-site': site } });
      expect(res.status, site).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
    expect((await fetch(`${url}/__field-notes`)).status).toBe(403);
  });

  it('writes notes to a configured directory, and allows configured origins', async () => {
    const url = await dev({ dir: 'notes', origins: ['http://app.test:5173'] });
    const { token } = (await (
      await fetch(`${url}/__field-notes`, { headers: { 'sec-fetch-site': 'same-origin' } })
    ).json()) as { token: string };
    const posted = await fetch(`${url}/__field-notes`, {
      method: 'POST',
      headers: {
        origin: 'http://app.test:5173',
        'content-type': 'application/json',
        'x-field-notes-token': token,
      },
      body: JSON.stringify(note),
    });
    expect(posted.status).toBe(201);
    expect(await readdir(join(root, 'notes', 'items'))).toHaveLength(1);
  });
});

/** The request line's target exactly as given: `fetch` would normalise it. */
async function raw(url: string, target: string, method = 'GET'): Promise<number> {
  const { port } = new URL(url);
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path: target, method }, (res) => {
      res.resume();
      done(res.statusCode ?? 0);
    });
    req.on('error', fail);
    req.end();
  });
}

/** Writes a note through the sink, plus a screenshot beside it. Returns its folder. */
async function seed(url: string, dir: string): Promise<string> {
  const { token } = (await (
    await fetch(`${url}/__field-notes`, { headers: { 'sec-fetch-site': 'same-origin' } })
  ).json()) as { token: string };
  const posted = await fetch(`${url}/__field-notes`, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json', 'x-field-notes-token': token },
    body: JSON.stringify(note),
  });
  expect(posted.status).toBe(201);
  const [id] = await readdir(join(dir, 'items'));
  await writeFile(join(dir, 'items', id ?? '', 'screenshot.png'), 'png');
  return `items/${id ?? ''}`;
}

/** Every request form for `path` (relative to the root, no leading slash). */
function forms(path: string): string[] {
  const list = [
    `/${path}`,
    `/${path}?raw`,
    `/${path}?import`,
    `/${path}?url`,
    `/${path}?import&raw`,
    `/@fs${root}/${path}`,
    `/@fs${root}/${path}?raw`,
    `/@id/${path}?import&raw`,
    `/@id/${path}?raw`,
    `/@id${root}/${path}?import&raw`,
    `/${path.replace(/^\./, '%2E')}`,
    `/./${path}`,
    `//${path}`,
    `/src/../${path}`,
  ];
  if (process.platform === 'darwin' || process.platform === 'win32')
    list.push(`/${path.toUpperCase()}`);
  return list;
}

describe('the notes folder', () => {
  beforeEach(async () => {
    root = await realpath(root);
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src', 'main.ts'), 'export const x = 1;');
  });

  async function expectHidden(url: string, folder: string): Promise<void> {
    const item = await seed(url, join(root, folder));
    const paths = [
      folder,
      `${folder}/`,
      `${folder}/.gitignore`,
      `${folder}/.token`,
      `${folder}/${item}/note.md`,
      `${folder}/${item}/screenshot.png`,
    ];
    const served: string[] = [];
    for (const path of paths) {
      for (const target of forms(path)) {
        for (const method of ['GET', 'HEAD']) {
          const status = await raw(url, target, method);
          if (status !== 403 && status !== 404)
            served.push(`${method} ${target} ${String(status)}`);
        }
      }
    }
    expect(served).toEqual([]);
    // The page, the app's modules and the sink still answer.
    expect(await (await fetch(`${url}/`)).text()).toContain('<p>app</p>');
    expect((await fetch(`${url}/src/main.ts`)).status).toBe(200);
    expect(
      (await fetch(`${url}/__field-notes`, { headers: { 'sec-fetch-site': 'same-origin' } }))
        .status,
    ).toBe(200);
  }

  it('is not served from the default dir', async () => {
    await expectHidden(await dev(), '.field-notes');
  });

  it('is not served from a dir inside the root', async () => {
    await expectHidden(await dev({ dir: 'src/notes' }), 'src/notes');
  });

  it('is not served under a base', async () => {
    server = await createServer({
      root,
      base: '/app/',
      configFile: false,
      logLevel: 'silent',
      plugins: [fieldNotes()],
      server: { port: 0, host: '127.0.0.1' },
    });
    await server.listen();
    const url = `http://localhost:${String((server.httpServer?.address() as AddressInfo).port)}`;
    await writeFile(join(root, '.field-notes', 'x.txt'), 'x');
    for (const target of [
      '/app/.field-notes/x.txt',
      '/app/.field-notes/x.txt?raw',
      `/app/@fs${root}/.field-notes/x.txt`,
      '/app/@id/.field-notes/x.txt?import&raw',
      `/app/@id${root}/.field-notes/x.txt?import&raw`,
    ]) {
      expect([403, 404], target).toContain(await raw(url, target));
    }
    expect((await fetch(`${url}/app/src/main.ts`)).status).toBe(200);
  });

  it('is not served from a dir inside the public folder, at its public path', async () => {
    // Written before the server starts, as Vite lists public files then.
    const notes = join(root, 'public', 'notes');
    await mkdir(join(notes, 'items', 'n0'), { recursive: true });
    await writeFile(join(notes, 'items', 'n0', 'note.md'), 'body');
    await writeFile(join(root, 'public', 'pub.txt'), 'public');
    const url = await dev({ dir: 'public/notes' });
    const served: string[] = [];
    for (const path of ['notes', 'notes/.gitignore', 'notes/items/n0/note.md']) {
      for (const target of [
        `/${path}`,
        `/${path}?raw`,
        `/./${path}`,
        `//${path}`,
        `/@id/${path}?import&raw`,
      ]) {
        const status = await raw(url, target);
        if (status !== 403 && status !== 404) served.push(`${target} ${String(status)}`);
      }
    }
    expect(served).toEqual([]);
    expect(await (await fetch(`${url}/pub.txt`)).text()).toBe('public');
  });

  it("refuses modules from the folder in the plugin's load hook, without its middleware", async () => {
    const notes = join(root, '.field-notes', 'items', 'n0');
    await mkdir(notes, { recursive: true });
    await writeFile(join(notes, 'note.md'), 'note-body');
    const { configureServer: _, ...loadOnly } = fieldNotes();
    server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [loadOnly],
      server: { port: 0, host: '127.0.0.1' },
    });
    await server.listen();
    const url = `http://localhost:${String((server.httpServer?.address() as AddressInfo).port)}`;
    const path = '.field-notes/items/n0/note.md';
    const served: string[] = [];
    for (const target of [
      `/@id/${path}?import&raw`,
      `/@id/${path}?raw`,
      `/@id${root}/${path}?import&raw`,
      `/${path}?import`,
      `/${path}?import&raw`,
      `/${path}?raw`,
      `/@fs${root}/${path}?raw`,
    ]) {
      const res = await fetch(`${url}${target}`, { headers: { 'sec-fetch-dest': 'script' } });
      const body = await res.text();
      if (res.ok || body.includes('note-body')) served.push(`${target} ${String(res.status)}`);
    }
    expect(served).toEqual([]);
    // The app's own imports from the folder are refused too.
    await expect(server.transformRequest(`/${path}?raw`)).rejects.toThrow('field-notes folder');
    await expect(server.transformRequest('/src/main.ts')).resolves.toBeTruthy();
  });

  it('leaves the root alone when dir is outside it', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'field-notes-outside-'));
    try {
      await mkdir(join(root, 'notes'));
      await writeFile(join(root, 'notes', 'page.txt'), 'served');
      const url = await dev({ dir: join(outside, 'notes') });
      expect(await (await fetch(`${url}/notes/page.txt`)).text()).toBe('served');
      expect(await (await fetch(`${url}/src/main.ts?raw`)).text()).toContain('export const x');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe('production builds', () => {
  it('leave the plugin out', async () => {
    const config = await resolveConfig(
      { root, configFile: false, logLevel: 'silent', plugins: [fieldNotes()] },
      'build',
    );
    expect(config.plugins.map((plugin) => plugin.name)).not.toContain('field-notes');
  });

  it('create no .field-notes directory', async () => {
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [fieldNotes()],
      build: { outDir: join(root, 'dist') },
    });
    expect(existsSync(join(root, 'dist', 'index.html'))).toBe(true);
    expect(existsSync(join(root, '.field-notes'))).toBe(false);
  });
});
