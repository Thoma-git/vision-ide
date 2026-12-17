// @ts-check
/**
 * Bounded file scans for the detectors (design §8.2). No dependencies: a small glob matcher
 * (Node's fs.globSync is stable only from 22.17, and these scans need caps anyway).
 *
 * - Globs match the whole path from the project root: `*` stays within one folder, `**`
 *   spans any number of folders (`src/**`), plus `?`, `[a-z]`, `[!a-z]` and `{ts,tsx}`.
 *   So `*.ts` is a file at the root; prefix `**` and a slash to mean anywhere.
 * - `|` separates alternatives: `playwright.config.*|cypress.config.*`.
 * - One walk of the project serves every detector of a run. It skips .git, .vision-ide
 *   (the model describes the code; its words would count as the code), dependency,
 *   vendored and build folders, and symbolic links (no loops, nothing outside the
 *   project). It stops after `entries` files and folders.
 * - Each detector reads at most `bytes` in all and `fileBytes` per file; binary files are
 *   passed over. When a cap stops a scan, the result says so, and the detector reports
 *   `unknown` rather than `absent` for what it didn't see.
 * - Patterns match one line at a time (lines cut at 4,000 characters), which also bounds
 *   the work a pattern can cause.
 * - A path that leaves the project (absolute, or with `..`) is never read.
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** @typedef {{ entries: number, bytes: number, fileBytes: number }} ScanLimits */
/** @typedef {{ files: string[], capped: boolean }} Listing */
/** @typedef {{ file: string, line: number, text: string }} Hit */

/** @type {Readonly<ScanLimits>} */
export const SCAN_LIMITS = Object.freeze({ entries: 50_000, bytes: 16 * 1024 * 1024, fileBytes: 1024 * 1024 });

/**
 * Folders a walk never enters: the model and the coding agents' own folders (their words
 * and skills about the code would count as the code: a skill installed in
 * `.claude/skills/` would match its own concern patterns), and dependency, vendored and
 * build folders.
 */
export const SKIP_DIRS = new Set([
  '.git', '.vision-ide', '.claude', '.agents', '.codex', '.cursor', '.gemini', '.windsurf',
  'node_modules', 'bower_components', 'jspm_packages', 'vendor', 'third_party', 'third-party',
  '.venv', 'venv', '__pycache__', '.tox', '.mypy_cache', '.pytest_cache', 'dist', 'build', 'out', 'target', '.next',
  '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '.cache', 'coverage', '.gradle', 'Pods', 'DerivedData',
]);

const MAX_LINE = 4000;
const GLOB_CHARS = /[*?[{]/;

/** @param {string} s */
export const isGlob = (s) => GLOB_CHARS.test(s);

/** @param {string} s @param {number} max */
const clip = (s, max) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);

/** @param {number} n */
const mb = (n) => `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;

/**
 * The alternatives of a path parameter, each a path or glob relative to the project root.
 * @param {string} spec
 * @returns {string[]}
 */
export const alternatives = (spec) => spec.split('|').map((s) => s.trim().replace(/^\.\//, '')).filter(Boolean);

/**
 * Does the path stay inside the project? No absolute paths, no `..`.
 * @param {string} rel
 */
export const insideProject = (rel) => !/^([/\\]|[A-Za-z]:)/.test(rel) && !rel.split(/[/\\]/).includes('..');

/**
 * @param {string} glob
 * @returns {RegExp}
 */
export function globToRegExp(glob) {
  return new RegExp(`^${globSource(glob)}$`);
}

/** @param {string} glob @returns {string} */
function globSource(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*' && (i === 0 || glob[i - 1] === '/')) {
      if (glob[i + 2] === '/') {
        out += '(?:[^/]*/)*'; // any folders, none included
        i += 2;
        continue;
      }
      if (i + 2 === glob.length) {
        out += '.*';
        i += 1;
        continue;
      }
    }
    if (c === '*') {
      out += '[^/]*';
      while (glob[i + 1] === '*') i += 1;
    } else if (c === '?') {
      out += '[^/]';
    } else if (c === '[') {
      const close = glob.indexOf(']', i + 2); // a ] right after [ is part of the set
      if (close === -1) {
        out += '\\[';
        continue;
      }
      const body = glob.slice(i + 1, close).replace(/\\/g, '\\\\');
      out += `[${body.startsWith('!') ? `^${body.slice(1)}` : body}]`;
      i = close;
    } else if (c === '{') {
      const close = closingBrace(glob, i);
      if (close === -1) {
        out += '\\{';
        continue;
      }
      out += `(?:${splitTop(glob.slice(i + 1, close)).map(globSource).join('|')})`;
      i = close;
    } else {
      out += c.replace(/[.+^$()|\\\]}]/g, '\\$&');
    }
  }
  return out;
}

/** @param {string} s @param {number} open @returns {number} */
function closingBrace(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '{') depth += 1;
    else if (s[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Split at the commas that aren't inside nested braces. @param {string} s */
function splitTop(s) {
  /** @type {string[]} */
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '{') depth += 1;
    else if (s[i] === '}') depth -= 1;
    else if (s[i] === ',' && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

/**
 * Every file of the project, in path order, up to the entry cap.
 * @param {string} root
 * @param {ScanLimits} limits
 * @returns {Listing}
 */
export function listFiles(root, limits) {
  /** @type {string[]} */
  const files = [];
  let seen = 0;
  let capped = false;
  /** @param {string} rel */
  const walk = (rel) => {
    /** @type {import('node:fs').Dirent[]} */
    let entries;
    try {
      entries = readdirSync(rel ? join(root, rel) : root, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (capped) return;
      if (++seen > limits.entries) {
        capped = true;
        return;
      }
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(path);
      } else if (e.isFile()) {
        files.push(path);
      }
    }
  };
  walk('');
  return { files, capped };
}

/** @param {ScanLimits} limits */
export const capNote = (limits) => `the scan stopped after ${limits.entries} files and folders (its limit), so not every file was seen`;

/**
 * The files a path parameter names, and whether the walk's cap may have hidden some.
 * - A plain path is looked up directly (even inside a skipped folder).
 * - A glob whose folder part is plain (`.github/workflows/*.yml`) reads that one folder.
 * - Any other glob is matched against the shared walk.
 * @param {string} spec  alternatives separated by `|`
 * @param {string} root
 * @param {() => Listing} listing
 * @returns {{ files: string[], capped: boolean, outside: string[] }}
 */
export function findFiles(spec, root, listing) {
  /** @type {Set<string>} */
  const files = new Set();
  /** @type {string[]} */
  const outside = [];
  let capped = false;
  for (const alt of alternatives(spec)) {
    if (!insideProject(alt)) {
      outside.push(alt);
      continue;
    }
    if (!isGlob(alt)) {
      if (lexists(join(root, alt))) files.add(alt);
      continue;
    }
    const slash = alt.lastIndexOf('/');
    const dir = slash === -1 ? '' : alt.slice(0, slash);
    if (!isGlob(dir) && !alt.slice(slash + 1).includes('**')) {
      const re = globToRegExp(alt.slice(slash + 1));
      try {
        for (const e of readdirSync(dir ? join(root, dir) : root, { withFileTypes: true })) {
          if ((e.isFile() || e.isSymbolicLink()) && re.test(e.name)) files.add(dir ? `${dir}/${e.name}` : e.name);
        }
      } catch {
        // no such folder
      }
      continue;
    }
    const re = globToRegExp(alt);
    const all = listing();
    for (const f of all.files) if (re.test(f)) files.add(f);
    capped ||= all.capped;
  }
  return { files: [...files].sort(), capped, outside };
}

/** @param {string} path */
function lexists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads files for one detector, within its byte budget.
 */
export class Reader {
  /** @param {string} root @param {ScanLimits} limits */
  constructor(root, limits) {
    this.root = root;
    this.limits = limits;
    this.bytes = 0;
    /** @type {string | null} why reading stopped early */
    this.stopped = null;
    /** @type {Record<string, string[]>} files passed over, by reason */
    this.passed = {};
  }

  /**
   * @param {string} rel
   * @returns {string | null}  null when passed over (see `passed`) or the budget is spent
   */
  read(rel) {
    const abs = join(this.root, rel);
    /** @param {string} why */
    const pass = (why) => {
      (this.passed[why] ??= []).push(rel);
      return null;
    };
    /** @type {import('node:fs').Stats} */
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      return pass('unreadable');
    }
    if (st.isSymbolicLink()) return pass('a link (not followed)');
    if (!st.isFile()) return pass('unreadable');
    if (st.size > this.limits.fileBytes) return pass(`over ${mb(this.limits.fileBytes)}`);
    if (this.bytes + st.size > this.limits.bytes) {
      this.stopped = `reading stopped after ${mb(this.bytes)} (the limit is ${mb(this.limits.bytes)}), so not every file was read`;
      return null;
    }
    this.bytes += st.size;
    /** @type {Buffer} */
    let buf;
    try {
      buf = readFileSync(abs);
    } catch {
      return pass('unreadable');
    }
    if (buf.subarray(0, 8000).includes(0)) return pass('binary');
    return buf.toString('utf8');
  }

  /**
   * The lines of these files that match, up to `max` hits.
   * @param {string[]} files
   * @param {RegExp} re  without the g flag
   * @param {number} [max]
   * @returns {{ hits: Hit[], read: number }}  `read`: files actually read
   */
  grep(files, re, max = 3) {
    /** @type {Hit[]} */
    const hits = [];
    let read = 0;
    for (const file of files) {
      const text = this.read(file);
      if (this.stopped) break;
      if (text === null) continue;
      read += 1;
      const lines = text.split('\n');
      for (let i = 0; i < lines.length && hits.length < max; i++) {
        const line = lines[i].length > MAX_LINE ? lines[i].slice(0, MAX_LINE) : lines[i];
        if (re.test(line)) hits.push({ file, line: i + 1, text: clip(line.trim(), 100) });
      }
      if (hits.length >= max) break;
    }
    return { hits, read };
  }

  /** What was passed over, as evidence lines. */
  notes() {
    const out = Object.entries(this.passed).map(([why, files]) => `passed over ${files.length} file${files.length === 1 ? '' : 's'} (${why}): ${listOf(files)}`);
    return this.stopped ? [this.stopped, ...out] : out;
  }
}

/** @param {Hit} h */
export const hitLine = (h) => `${h.file}:${h.line}: ${h.text}`;

/**
 * Up to `max` items, then "and N more".
 * @param {string[]} items @param {number} [max]
 */
export function listOf(items, max = 5) {
  return items.length <= max ? items.join(', ') : `${items.slice(0, max).join(', ')} and ${items.length - max} more`;
}
