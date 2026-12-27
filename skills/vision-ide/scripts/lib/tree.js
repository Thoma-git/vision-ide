// @ts-check
/**
 * File views for reading .vision-ide/: the disk itself, or the disk plus pending changes.
 *
 * `patch` records every change a patch makes in an Overlay, builds the index through it,
 * validates that, and calls `commit` only when the result is valid (design §5.2–5.3).
 * The overlay shows exactly what the disk will hold after the commit: `commit` deletes
 * only the files the overlay deleted, and removes only folders that end up empty.
 *
 * Paths are relative to .vision-ide/ and '/'-separated; '' is the folder itself.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/**
 * @typedef {object} Tree
 * @property {(rel: string) => boolean} isFile
 * @property {(rel: string) => boolean} isDir
 * @property {(rel: string) => string[]} list      visible entries (no leading dot), sorted; [] if not a folder
 * @property {(rel: string) => string} read        UTF-8 text
 * @property {(rel: string) => Buffer} readBytes
 * @property {(rel: string) => string[]} allFiles  every file under a folder, hidden ones too, sorted
 */

/**
 * @typedef {object} Changes
 * @property {Map<string, Buffer | string>} writes   path → new content (only real changes)
 * @property {string[]} deletes                      files to remove
 * @property {string[]} prune                        folders to remove once empty
 */

/** A file patch can't handle safely (a symbolic link). */
export class UnsupportedFileError extends Error {}

/** @param {string} dir @param {string} name @returns {string} */
export const childPath = (dir, name) => (dir ? `${dir}/${name}` : name);

/** @param {string} rel @param {string} dir @returns {boolean} rel is dir or lies inside it */
export const isWithin = (rel, dir) => rel === dir || rel.startsWith(`${dir}/`);

/**
 * @param {string} root absolute path of the .vision-ide/ folder
 * @returns {Tree}
 */
export function diskTree(root) {
  /** @param {string} rel */
  const abs = (rel) => (rel ? join(root, ...rel.split('/')) : root);
  /** @param {string} rel @returns {'file' | 'dir' | null} */
  const kindOf = (rel) => {
    try {
      const s = statSync(abs(rel));
      return s.isFile() ? 'file' : s.isDirectory() ? 'dir' : null;
    } catch {
      return null;
    }
  };
  return {
    isFile: (rel) => kindOf(rel) === 'file',
    isDir: (rel) => kindOf(rel) === 'dir',
    list: (rel) => (kindOf(rel) === 'dir' ? readdirSync(abs(rel)).filter((n) => !n.startsWith('.')).sort() : []),
    read: (rel) => readFileSync(abs(rel), 'utf8'),
    readBytes: (rel) => readFileSync(abs(rel)),
    allFiles(rel) {
      /** @type {string[]} */
      const out = [];
      /** @param {string} dir */
      const walk = (dir) => {
        for (const e of readdirSync(abs(dir), { withFileTypes: true })) {
          const p = childPath(dir, e.name);
          if (e.isSymbolicLink()) throw new UnsupportedFileError(`${p} is a symbolic link; patch does not move or delete links, so do this by hand`);
          if (e.isDirectory()) walk(p);
          else out.push(p);
        }
      };
      if (kindOf(rel) === 'dir') walk(rel);
      return out.sort();
    },
  };
}

/** A tree with pending writes and deletes on top of another tree. */
export class Overlay {
  /** @param {Tree} base */
  constructor(base) {
    this.base = base;
    /** @type {Map<string, Buffer | string | null>} path → content, or null when deleted */
    this.files = new Map();
    /** @type {Set<string>} */
    this.pruned = new Set();
  }

  /** @param {string} rel @param {Buffer | string} content */
  write(rel, content) {
    this.files.set(rel, content);
  }

  /** @param {string} rel */
  delete(rel) {
    this.files.set(rel, null);
  }

  /** Remove the folder, and the folders in it, if they are empty after the deletes. @param {string} rel */
  prune(rel) {
    this.pruned.add(rel);
  }

  /** @param {string} rel */
  isFile(rel) {
    const f = this.files.get(rel);
    return f === undefined ? this.base.isFile(rel) : f !== null;
  }

  /** @param {string} rel */
  isDir(rel) {
    if (this.#writesUnder(rel)) return true;
    if (!this.base.isDir(rel)) return false;
    if (![...this.pruned].some((p) => isWithin(rel, p))) return true;
    // In a pruned folder: it survives the commit only if a file in it does.
    return this.base.allFiles(rel).some((f) => !this.files.has(f));
  }

  /** @param {string} rel */
  list(rel) {
    const names = new Set(this.base.list(rel));
    const prefix = rel ? `${rel}/` : '';
    for (const [path, content] of this.files) {
      if (content === null || !path.startsWith(prefix)) continue;
      const name = path.slice(prefix.length).split('/')[0];
      if (!name.startsWith('.')) names.add(name);
    }
    return [...names].filter((n) => this.isFile(childPath(rel, n)) || this.isDir(childPath(rel, n))).sort();
  }

  /** @param {string} rel */
  read(rel) {
    return this.readBytes(rel).toString('utf8');
  }

  /** @param {string} rel */
  readBytes(rel) {
    const f = this.files.get(rel);
    if (f === null) throw new Error(`${rel} has been deleted`);
    if (f === undefined) return this.base.readBytes(rel);
    return typeof f === 'string' ? Buffer.from(f, 'utf8') : f;
  }

  /** @param {string} rel */
  allFiles(rel) {
    const out = new Set(this.base.allFiles(rel).filter((f) => this.files.get(f) !== null));
    for (const [path, content] of this.files) if (content !== null && isWithin(path, rel) && path !== rel) out.add(path);
    return [...out].sort();
  }

  /** @returns {Changes} only what really differs from the base */
  changes() {
    /** @type {Map<string, Buffer | string>} */
    const writes = new Map();
    /** @type {string[]} */
    const deletes = [];
    for (const [path, content] of [...this.files].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (content === null) {
        if (this.base.isFile(path)) deletes.push(path);
      } else if (!this.base.isFile(path) || !this.base.readBytes(path).equals(Buffer.from(content))) {
        writes.set(path, content);
      }
    }
    return { writes, deletes, prune: [...this.pruned].sort() };
  }

  /** @param {string} rel */
  #writesUnder(rel) {
    for (const [path, content] of this.files) if (content !== null && path.startsWith(`${rel}/`)) return true;
    return false;
  }
}

/**
 * Write changes to disk: new content first (temp file + rename, atomic per file), then
 * the deletes, then the empty folders. A crash in between leaves extra files rather than
 * missing ones; `validate` reports them and git has the previous state.
 * @param {string} root absolute path of the .vision-ide/ folder
 * @param {Changes} changes
 */
export function commit(root, { writes, deletes, prune }) {
  /** @param {string} rel */
  const abs = (rel) => join(root, ...rel.split('/'));
  for (const [rel, content] of writes) {
    const target = abs(rel);
    mkdirSync(dirname(target), { recursive: true });
    // Hidden name, so a temp file left by a crash is never read as content.
    const tmp = join(dirname(target), `.${basename(target)}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`);
    writeFileSync(tmp, content);
    renameSync(tmp, target);
  }
  for (const rel of deletes) rmSync(abs(rel), { force: true });
  for (const rel of [...prune].sort((a, b) => b.length - a.length)) removeEmptyDirs(abs(rel));
}

/** Remove a folder and the folders in it, as far as they hold no files. @param {string} dir */
function removeEmptyDirs(dir) {
  /** @type {import('node:fs').Dirent[]} */
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) if (e.isDirectory()) removeEmptyDirs(join(dir, e.name));
  try {
    rmdirSync(dir);
  } catch {
    // not empty: a file is still there, so the folder stays
  }
}
