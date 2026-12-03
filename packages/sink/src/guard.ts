// Answers 404 for request paths under the notes folder, ahead of the dev
// server's own static file handling, so the folder is never served as a page
// asset. Shared by the Vite plugin and the Connect middleware.
import { realpathSync } from 'node:fs';
import { isAbsolute, posix, relative, resolve, sep } from 'node:path';
import type { SinkHandler } from './handler.ts';

// The filesystems these platforms default to ignore case, so `/.FIELD-NOTES/`
// names the same folder.
const FOLD_CASE = process.platform === 'darwin' || process.platform === 'win32';

function within(dir: string, file: string): boolean {
  const rel = FOLD_CASE ? relative(dir.toLowerCase(), file.toLowerCase()) : relative(dir, file);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** Where a server maps request paths onto the filesystem. */
export interface ServedRoot {
  /** The folder a request for `/` maps to. */
  readonly root: string;
  /** A URL prefix stripped before mapping, such as Vite's `base`. Default `/`. */
  readonly base?: string | undefined;
}

/**
 * Whether `url` maps to `dir` or a path under it, for a server that maps
 * request paths onto `root`. The query is ignored, so `?raw`, `?import` and
 * `?url` forms map like the plain path. Vite's `/@fs/<absolute path>` maps to
 * that path. `dirs` holds the folder under each name it has (as resolved, and
 * with symlinks followed).
 */
export function isUnderDir(url: string, dirs: readonly string[], served: ServedRoot): boolean {
  // The path as sent, up to the query: parsing `//x/y` against a base would
  // read `x` as a host. An absolute-form target (`http://host/path`) gives
  // its pathname.
  let path = url.startsWith('/') ? url.replace(/[?#].*$/s, '') : (URL.parse(url)?.pathname ?? '/');
  try {
    path = decodeURIComponent(path);
  } catch {
    // A malformed escape: map the path as it was sent.
  }
  // Resolve `.`, `..` and doubled slashes the way a static server does:
  // `..` stops at `/`, so a path never maps above the root.
  path = posix.resolve('/', path);
  const base = served.base ?? '/';
  if (base !== '/' && path.startsWith(base)) path = `/${path.slice(base.length)}`;
  const file = path.startsWith('/@fs/')
    ? resolve(path.slice('/@fs'.length))
    : resolve(served.root, `.${path}`);
  return dirs.some((dir) => within(dir, file));
}

/** `dir` as resolved and with symlinks followed. `dir` must exist. */
export function namesOf(dir: string): readonly string[] {
  const real = realpathSync(dir);
  return real === dir ? [dir] : [dir, real];
}

/**
 * `handler`, preceded by a 404 for any request under `dir`. `dir` must
 * exist: the sink creates it before mounting.
 */
export function guardNotesFolder(
  handler: SinkHandler,
  dir: string,
  served: ServedRoot,
): SinkHandler {
  const dirs = namesOf(dir);
  return (req, res, next) => {
    if (isUnderDir(req.url ?? '/', dirs, served)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    handler(req, res, next);
  };
}
