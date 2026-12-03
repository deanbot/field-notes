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

/** Whether the file path `file` is `dir` or under it, for any of `dirs`. */
export function isFileUnderDir(file: string, dirs: readonly string[]): boolean {
  const path = resolve(file);
  return dirs.some((dir) => within(dir, path));
}

/** Where a server maps request paths onto the filesystem. */
export interface ServedRoot {
  /**
   * The folders a request for `/` maps to, such as Vite's root and its
   * public folder.
   */
  readonly roots: readonly string[];
  /** A URL prefix stripped before mapping, such as Vite's `base`. Default `/`. */
  readonly base?: string | undefined;
}

/**
 * Whether `url` maps to `dir` or a path under it, for a server that maps
 * request paths onto each of `roots`. The query is ignored, so `?raw`,
 * `?import` and `?url` forms map like the plain path. Vite's prefixes are
 * mapped as Vite maps them: `/@fs/<absolute path>` to that path, and
 * `/@id/<id>` to the id, from each root and as an absolute path. `dirs`
 * holds the folder under each name it has (as resolved, and with symlinks
 * followed).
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
  const files: string[] = [];
  const map = (from: string): void => {
    if (from.startsWith('/@fs/')) files.push(resolve(from.slice('/@fs'.length)));
    else for (const root of served.roots) files.push(resolve(root, `.${from}`));
  };
  if (path.startsWith('/@id/')) {
    // What's left is a module id: a path from the root, or an absolute path.
    const id = posix.resolve('/', path.slice('/@id/'.length));
    map(id);
    files.push(resolve(id));
  } else {
    map(path);
  }
  return files.some((file) => isFileUnderDir(file, dirs));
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
