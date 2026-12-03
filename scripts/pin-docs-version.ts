// The docs pin `@deanbot/field-notes@<version>` and run the CLI without
// fetching it. `check:docs` holds them to that with the helpers here, and run
// as a script (by `pnpm run version-packages`, in the release PR), this
// rewrites every pin to the version `changeset version` just set.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const PACKAGE = '@deanbot/field-notes';
const SEMVER = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?`;
/** Written where a doc means "a version" rather than this one. */
const PLACEHOLDER = '<version>';

/** Every markdown file that documents the project, relative to `root`. */
export function docFiles(root: string): string[] {
  const files = ['README.md', 'CONTRIBUTING.md', 'PLAN.md', 'spec/SPEC.md'];
  for (const entry of readdirSync(join(root, 'docs'), { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(relative(root, join(entry.parentPath, entry.name)));
    }
  }
  for (const example of readdirSync(join(root, 'examples'))) {
    if (existsSync(join(root, 'examples', example, 'README.md'))) {
      files.push(`examples/${example}/README.md`);
    }
  }
  for (const name of readdirSync(join(root, '.changeset'))) {
    if (name.endsWith('.md') && name !== 'README.md') files.push(`.changeset/${name}`);
  }
  return files;
}

/** `text` with every pinned version of the package set to `version`. */
export function repin(text: string, version: string): string {
  return text.replace(
    new RegExp(`${PACKAGE}@${SEMVER}(?![\\w-]|\\.\\d)`, 'g'),
    `${PACKAGE}@${version}`,
  );
}

/** The pins in `text` that name anything but `version` (or the placeholder). */
export function stalePins(text: string, version: string): string[] {
  return [...text.matchAll(new RegExp(`${PACKAGE}@([^\\s\`'")\\]]*)`, 'g'))]
    .map((match) => (match[1] ?? '').replace(/[.,;:]+$/, ''))
    .filter((pin) => pin !== version && pin !== PLACEHOLDER)
    .map((pin) => `${PACKAGE}@${pin}`);
}

// A runner that downloads a package it doesn't find, then any flags, then the
// package: `npx --no field-notes`, `pnpm dlx @deanbot/field-notes@1.0.0`.
const RUNNER =
  /\b(npx|bunx|pnpm\s+dlx|yarn\s+dlx)((?:\s+-\S+)*)\s+((?:@deanbot\/)?field-notes)(@\S*)?(\s+-\S*)?/g;

/**
 * What's wrong with how a line of code runs the CLI: only `npx --no field-notes`
 * (the project's own bin, never installed) or the scoped package at a pinned
 * version may be run.
 */
export function fetchProblems(line: string): string[] {
  const problems: string[] = [];
  for (const [, runner = '', flags = '', name = '', pin, option] of line.matchAll(RUNNER)) {
    if (name === 'field-notes') {
      if (runner !== 'npx' || !/\s--no(?=\s|$)/.test(flags)) {
        problems.push(`\`${runner} field-notes\` may download it: use \`npx --no field-notes\``);
      } else if (option && !/\s--(?=\s|$)/.test(flags)) {
        // npx's own parsing takes an option straight after `--no <name>`.
        problems.push(
          `npx takes \`${option.trim()}\` as its own: write \`npx --no -- field-notes\``,
        );
      }
    } else if (!pin || pin === '@') {
      problems.push(`\`${runner} ${PACKAGE}\` isn't pinned: name its version`);
    }
  }
  return problems;
}

if (process.argv[1] === import.meta.filename) {
  const root = resolve(import.meta.dirname, '..');
  const { version } = JSON.parse(
    readFileSync(join(root, 'packages/field-notes/package.json'), 'utf8'),
  ) as { version: string };
  for (const file of docFiles(root)) {
    const path = join(root, file);
    const text = readFileSync(path, 'utf8');
    const pinned = repin(text, version);
    if (pinned !== text) {
      writeFileSync(path, pinned);
      console.log(`pinned ${PACKAGE}@${version} in ${file}`);
    }
  }
}
