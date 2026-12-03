import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { type Server, createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fieldNotesMiddleware } from './middleware.ts';
import type { SinkHandler } from './handler.ts';

let root: string;
let server: Server | undefined;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'field-notes-middleware-'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await new Promise((done) => {
    if (server) server.close(done);
    else done(undefined);
  });
  server = undefined;
  await rm(root, { recursive: true, force: true });
});

/** A Connect-style app: the middleware, then a fallback that answers "app". */
async function app(middleware: SinkHandler): Promise<string> {
  const running = createServer((req, res) => {
    middleware(req, res, () => {
      res.end('app');
    });
  });
  server = running;
  await new Promise<void>((done) => running.listen(0, '127.0.0.1', done));
  return `http://localhost:${String((running.address() as AddressInfo).port)}`;
}

const token = async (url: string): Promise<Response> =>
  fetch(`${url}/__field-notes`, { headers: { 'sec-fetch-site': 'same-origin' } });

describe('the middleware', () => {
  it('takes notes at /__field-notes and passes other requests on', async () => {
    const url = await app(fieldNotesMiddleware({ dir: join(root, '.field-notes') }));
    expect(await (await fetch(`${url}/page`)).text()).toBe('app');
    const { token: value } = (await (await token(url)).json()) as { token: string };
    const posted = await fetch(`${url}/__field-notes`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json', 'x-field-notes-token': value },
      body: JSON.stringify({
        schema: 1,
        status: 'open',
        created: '2026-10-09T18:42:11.204Z',
        body: 'x',
      }),
    });
    expect(posted.status).toBe(201);
    expect(await readdir(join(root, '.field-notes', 'items'))).toHaveLength(1);
  });

  it('stands aside in production: no directory, no token, every request passed on', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const url = await app(fieldNotesMiddleware({ dir: join(root, '.field-notes') }));
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.lastCall?.[0]).toContain('force: true');
    expect(await (await token(url)).text()).toBe('app');
    expect(await (await fetch(`${url}/__field-notes`, { method: 'POST' })).text()).toBe('app');
    expect(await readdir(root)).toEqual([]);
  });

  it('mounts in production when forced', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const url = await app(fieldNotesMiddleware({ dir: join(root, '.field-notes'), force: true }));
    expect((await token(url)).status).toBe(200);
  });

  describe('ahead of a static file handler rooted at the working directory', () => {
    /** The middleware, then a handler serving any file under `root`, then "app". */
    async function staticApp(middleware: SinkHandler): Promise<{ url: string; reached: string[] }> {
      const reached: string[] = [];
      const running = createServer((req, res) => {
        middleware(req, res, () => {
          reached.push(req.url ?? '');
          const path = decodeURIComponent((req.url ?? '/').replace(/[?#].*$/s, ''));
          readFile(join(root, path)).then(
            (body) => res.end(body),
            () => res.end('app'),
          );
        });
      });
      server = running;
      await new Promise<void>((done) => running.listen(0, '127.0.0.1', done));
      return {
        url: `http://localhost:${String((running.address() as AddressInfo).port)}`,
        reached,
      };
    }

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

    beforeEach(async () => {
      root = await realpath(root);
      vi.spyOn(process, 'cwd').mockReturnValue(root);
      await writeFile(join(root, 'page.html'), '<p>page</p>');
    });

    async function expectHidden(dir: string | undefined, folder: string): Promise<void> {
      const { url, reached } = await staticApp(
        fieldNotesMiddleware(dir === undefined ? {} : { dir }),
      );
      const { token: value } = (await (await token(url)).json()) as { token: string };
      const posted = await fetch(`${url}/__field-notes`, {
        method: 'POST',
        headers: { origin: url, 'content-type': 'application/json', 'x-field-notes-token': value },
        body: JSON.stringify({
          schema: 1,
          status: 'open',
          created: '2026-10-09T18:42:11.204Z',
          body: 'x',
        }),
      });
      expect(posted.status).toBe(201);
      const [id] = await readdir(join(root, folder, 'items'));
      const item = `items/${id ?? ''}`;
      await writeFile(join(root, folder, item, 'screenshot.png'), 'png');
      const targets = [
        folder,
        `${folder}/.gitignore`,
        `${folder}/.token`,
        `${folder}/${item}/note.md`,
        `${folder}/${item}/screenshot.png`,
      ].flatMap((path) => [
        `/${path}`,
        `/${path}?raw`,
        `/${path.replace(/^\./, '%2E')}`,
        `/./${path}`,
        `//${path}`,
        `/x/../${path}`,
      ]);
      reached.length = 0;
      const served: string[] = [];
      for (const target of targets) {
        for (const method of ['GET', 'HEAD']) {
          const status = await raw(url, target, method);
          if (status !== 404) served.push(`${method} ${target} ${String(status)}`);
        }
      }
      expect(served).toEqual([]);
      // None of them reached the static handler.
      expect(reached).toEqual([]);
      // The page and the sink still answer.
      expect(await (await fetch(`${url}/page.html`)).text()).toBe('<p>page</p>');
      expect((await token(url)).status).toBe(200);
    }

    it('answers 404 for the default dir', async () => {
      await expectHidden(undefined, '.field-notes');
    });

    it('answers 404 for a dir inside the working directory', async () => {
      await expectHidden('public/notes', 'public/notes');
    });

    it('leaves paths alone when dir is outside the working directory', async () => {
      const outside = await mkdtemp(join(tmpdir(), 'field-notes-outside-'));
      try {
        await mkdir(join(root, 'notes'));
        await writeFile(join(root, 'notes', 'page.txt'), 'served');
        const { url } = await staticApp(fieldNotesMiddleware({ dir: join(outside, 'notes') }));
        expect(await (await fetch(`${url}/notes/page.txt`)).text()).toBe('served');
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });

  it('defaults to .field-notes in the working directory', () => {
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    fieldNotesMiddleware();
    return expect(readdir(join(root, '.field-notes'))).resolves.toContain('.token');
  });
});
