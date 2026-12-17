// @ts-check
/**
 * Watch .vision-ide/ for changes, so the page updates when files change (design §6, V5).
 *
 * It uses `fs.watch` with `recursive: true` and falls back to polling (every 500 ms)
 * where that isn't available. runtime/ (the server's own files) and hidden files
 * (patch's temp files) are ignored. Bursts of changes are debounced into one call.
 */
import { readdirSync, statSync, watch } from 'node:fs';
import { join, sep } from 'node:path';

/**
 * @param {string} dir
 * @param {() => void} onChange
 * @param {{ debounceMs?: number, ignore?: (rel: string) => boolean, poll?: boolean }} [options]
 * @returns {{ close(): void, mode: 'watch' | 'poll' }}
 */
export function watchTree(dir, onChange, { debounceMs = 150, ignore = () => false, poll = false } = {}) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const fire = () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, debounceMs);
  };
  /** @param {string} rel */
  const relevant = (rel) => !rel.split(/[\\/]/).some((s) => s.startsWith('.')) && !ignore(rel.split(sep).join('/'));

  if (!poll) {
    try {
      const watcher = watch(dir, { recursive: true }, (_event, filename) => {
        if (filename === null || relevant(String(filename))) fire();
      });
      watcher.on('error', () => {}); // e.g. the folder was removed; the server keeps running
      return { mode: 'watch', close: () => { clearTimeout(timer); watcher.close(); } };
    } catch {
      // recursive watching is not supported here: poll instead
    }
  }

  let last = signature(dir, relevant);
  const interval = setInterval(() => {
    const now = signature(dir, relevant);
    if (now !== last) {
      last = now;
      fire();
    }
  }, 500);
  return { mode: 'poll', close: () => { clearTimeout(timer); clearInterval(interval); } };
}

/**
 * Paths, sizes and modification times of every relevant file.
 * @param {string} dir @param {(rel: string) => boolean} relevant
 * @returns {string}
 */
function signature(dir, relevant) {
  /** @type {string[]} */
  const parts = [];
  /** @param {string} rel */
  const walk = (rel) => {
    /** @type {import('node:fs').Dirent[]} */
    let entries;
    try {
      entries = readdirSync(join(dir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (!relevant(child)) continue;
      if (e.isDirectory()) walk(child);
      else {
        try {
          const s = statSync(join(dir, child));
          parts.push(`${child}:${s.size}:${s.mtimeMs}`);
        } catch {
          // removed meanwhile
        }
      }
    }
  };
  walk('');
  return parts.sort().join('\n');
}
