// `@deanbot/field-notes/vite`: mounts the sink on Vite's dev server. Dev only
// (`apply: 'serve'`), and nothing happens until the dev server starts, so
// `vite build` and `vite preview` never touch `.field-notes/`.
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { guardNotesFolder, isFileUnderDir, namesOf } from './guard.ts';
import { type SinkHandler, createSinkHandler } from './handler.ts';
import { DEFAULT_ALLOWED_ORIGINS } from './origin.ts';
import { prepareSinkDir } from './setup.ts';

export interface FieldNotesViteOptions {
  /** Where notes go. Default `.field-notes` in Vite's root. */
  readonly dir?: string | undefined;
  /**
   * Page origins allowed besides loopback over http and https, such as
   * `http://app.test:5173` for a custom dev hostname.
   */
  readonly origins?: readonly string[] | undefined;
}

/** The parts of Vite's dev server the plugin uses. */
export interface FieldNotesViteServer {
  readonly config: { readonly root: string; readonly base: string; readonly publicDir: string };
  readonly middlewares: { readonly use: (handler: SinkHandler) => unknown };
}

/**
 * A Vite plugin, typed structurally so this package needs no Vite types.
 * Assignable to Vite's `Plugin`.
 */
export interface FieldNotesVitePlugin {
  readonly name: 'field-notes';
  readonly apply: 'serve';
  readonly enforce: 'pre';
  readonly configResolved: (config: { readonly root: string }) => void;
  readonly load: (id: string) => null;
  readonly configureServer: (server: FieldNotesViteServer) => void;
}

/**
 * Takes notes at `/__field-notes` on the dev server. A widget on the dev
 * server's pages gets the token from there, so it needs no options, as long
 * as the page is opened on this machine. A page on another device (`vite
 * --host`) needs `token` given, and its origin in `origins`.
 */
export function fieldNotes(options: FieldNotesViteOptions = {}): FieldNotesVitePlugin {
  const notesDir = (root: string): string => resolve(root, options.dir ?? '.field-notes');
  let resolvedDir: string | undefined;
  let names: readonly string[] | undefined;
  return {
    name: 'field-notes',
    apply: 'serve',
    enforce: 'pre',
    configResolved: (config) => {
      resolvedDir = notesDir(config.root);
      names = undefined;
    },
    // Refuses to load a module from the notes folder, whatever the request
    // looked like, and whether a request or the app's own source asked.
    load: (id) => {
      if (resolvedDir === undefined || id.startsWith('\0')) return null;
      // Followed symlinks too, once the folder exists.
      names ??= existsSync(resolvedDir) ? namesOf(resolvedDir) : undefined;
      const file = id.replace(/[?#].*$/s, '');
      if (isAbsolute(file) && isFileUnderDir(file, names ?? [resolvedDir])) {
        throw new Error(`${file} is in the field-notes folder, which the dev server doesn't load`);
      }
      return null;
    },
    configureServer: (server) => {
      const { root, base, publicDir } = server.config;
      const dir = notesDir(root);
      const token = prepareSinkDir(dir);
      // Before Vite's own middlewares, which would answer the path first, and
      // would serve the notes folder's files as page assets.
      server.middlewares.use(
        guardNotesFolder(
          createSinkHandler({
            dir,
            token,
            allowedOrigins: [...DEFAULT_ALLOWED_ORIGINS, ...(options.origins ?? [])],
            tokenToSameOrigin: true,
          }),
          dir,
          // Vite serves the public folder at `/` too ('' when it's off).
          { roots: publicDir ? [root, publicDir] : [root], base },
        ),
      );
    },
  };
}
