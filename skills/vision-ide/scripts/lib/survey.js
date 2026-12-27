// @ts-check
/**
 * The facts about an existing repo, collected without a model (VISION §19 H1, H2; design
 * §16.1): what is there, how big it is, where the work happens. The agent starts from
 * this instead of listing folders itself.
 *
 * Files come from git when there is one, so ignored files stay out; the folders that
 * lib/detectors/scan.js skips (dependencies, builds, the agents' own) are left out too.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { globToRegExp, listFiles, SCAN_LIMITS, SKIP_DIRS } from './detectors/scan.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */

/** @type {Record<string, string>} */
const LANGUAGES = {
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.mts': 'TypeScript', '.cts': 'TypeScript', '.js': 'JavaScript', '.jsx': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript',
  '.py': 'Python', '.rs': 'Rust', '.go': 'Go', '.java': 'Java', '.kt': 'Kotlin', '.swift': 'Swift', '.c': 'C', '.h': 'C', '.cpp': 'C++', '.cc': 'C++', '.hpp': 'C++',
  '.cs': 'C#', '.rb': 'Ruby', '.php': 'PHP', '.dart': 'Dart', '.scala': 'Scala', '.ex': 'Elixir', '.exs': 'Elixir', '.lua': 'Lua', '.zig': 'Zig', '.hs': 'Haskell', '.r': 'R', '.jl': 'Julia',
  '.vue': 'Vue', '.svelte': 'Svelte', '.astro': 'Astro', '.html': 'HTML', '.css': 'CSS', '.scss': 'CSS', '.sql': 'SQL', '.sh': 'Shell', '.gd': 'GDScript', '.ipynb': 'Notebook', '.tf': 'Terraform',
};
const MANIFESTS = new Set([
  'package.json', 'pnpm-workspace.yaml', 'turbo.json', 'nx.json', 'pyproject.toml', 'requirements.txt', 'setup.py', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'Gemfile', 'composer.json', 'pubspec.yaml', 'Package.swift', 'CMakeLists.txt', 'Makefile', 'Dockerfile', 'docker-compose.yml', 'compose.yaml', 'tauri.conf.json', 'vercel.json', 'fly.toml', 'wrangler.toml',
]);
/** Documents that say nothing about a plan on their own. */
const PLAIN_DOCS = /^(readme|license|licence|copying|changelog|contributing|code_of_conduct|security|claude|agents|gemini)\b/i;
const FILE_BYTES = 1024 * 1024;

/** @param {string} file */
export const isSource = (file) => Object.hasOwn(LANGUAGES, extname(file).toLowerCase());
/** @param {string} file */
export const isDoc = (file) => /\.(md|mdx|markdown|rst|adoc)$/i.test(file);

/** @param {string} root @param {string[]} args @returns {string | null} stdout, or null when git fails */
export function git(root, args) {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

/** The project's own files, '/'-separated. @param {string} root @returns {string[]} */
export function projectFiles(root) {
  const out = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  const files = out === null ? listFiles(root, SCAN_LIMITS).files : [...new Set(out.split('\0').filter(Boolean))].sort();
  return files.filter((f) => !f.split('/').slice(0, -1).some((d) => SKIP_DIRS.has(d))).slice(0, SCAN_LIMITS.entries);
}

/** @param {string} root @param {string} file @returns {string | null} null when unreadable, large or binary */
export function readText(root, file) {
  try {
    const path = join(root, file);
    if (statSync(path).size > FILE_BYTES) return null;
    const buf = readFileSync(path);
    return buf.subarray(0, 8000).includes(0) ? null : buf.toString('utf8');
  } catch {
    return null;
  }
}

/** Is there something to scan: code, or documents beyond the usual ones? @param {string} root @returns {boolean} */
export function hasContent(root) {
  const files = projectFiles(root);
  return files.some(isSource) || files.filter((f) => isDoc(f) && !PLAIN_DOCS.test(basename(f))).length > 1;
}

/** @typedef {{ path: string, files: number, lines: number, languages: string[] }} Folder */
/** @typedef {{ file: string, title: string, lines: number, open: number }} Doc  open: unchecked items */
/**
 * @typedef {object} Survey
 * @property {boolean} existing
 * @property {number} files
 * @property {{ language: string, files: number, lines: number }[]} languages
 * @property {Folder[]} folders
 * @property {string[]} manifests
 * @property {string[]} workflows
 * @property {number} tests
 * @property {Doc[]} docs
 * @property {{ commits: number, first: string, last: string, authors: number, active: { path: string, commits: number }[] } | null} git
 */

/** @param {string} root @returns {Survey} */
export function survey(root) {
  const files = projectFiles(root);
  /** @type {Map<string, { files: number, lines: number }>} */
  const languages = new Map();
  /** @type {Map<string, { files: number, lines: number, languages: Map<string, number> }>} */
  const folders = new Map();
  /** @type {Doc[]} */
  const docs = [];
  for (const file of files) {
    const doc = isDoc(file);
    if (!doc && !isSource(file)) continue;
    const text = readText(root, file);
    if (text === null) continue;
    const lines = text.split('\n').length;
    if (doc) {
      docs.push({ file, title: /^#\s+(.+)$/m.exec(text)?.[1].trim().slice(0, 80) ?? '', lines, open: (text.match(/^\s*[-*]\s+\[ \]\s+\S/gm) ?? []).length });
      continue;
    }
    const language = LANGUAGES[extname(file).toLowerCase()];
    const l = languages.get(language) ?? { files: 0, lines: 0 };
    languages.set(language, { files: l.files + 1, lines: l.lines + lines });
    const parts = file.split('/').slice(0, -1);
    for (let n = 1; n <= Math.min(4, parts.length); n++) {
      const path = parts.slice(0, n).join('/');
      const f = folders.get(path) ?? { files: 0, lines: 0, languages: new Map() };
      f.files += 1;
      f.lines += lines;
      f.languages.set(language, (f.languages.get(language) ?? 0) + lines);
      folders.set(path, f);
    }
  }
  const total = [...languages.values()].reduce((n, l) => n + l.lines, 0);
  return {
    existing: hasContent(root),
    files: files.length,
    languages: [...languages].map(([language, l]) => ({ language, ...l })).sort((a, b) => b.lines - a.lines),
    // Folders with a real share of the code; one that only wraps a single folder adds nothing.
    folders: [...folders].filter(([path, f]) => f.lines >= Math.max(20, total * 0.01)
        && ![...folders].some(([p, x]) => p.startsWith(`${path}/`) && x.files === f.files))
      .map(([path, f]) => ({ path, files: f.files, lines: f.lines, languages: [...f.languages].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([l]) => l) }))
      .sort((a, b) => (a.path < b.path ? -1 : 1)),
    manifests: files.filter((f) => MANIFESTS.has(basename(f))),
    workflows: files.filter((f) => /^\.github\/workflows\/|^\.gitlab-ci|^\.circleci\/|^azure-pipelines|^Jenkinsfile/.test(f)),
    tests: files.filter((f) => isSource(f) && /(^|\/)(tests?|__tests__|spec|e2e)\/|[._-](test|spec)\.\w+$|(^|\/)test_\w+\.py$/.test(f)).length,
    docs: docs.sort((a, b) => a.file.split('/').length - b.file.split('/').length || b.lines - a.lines),
    git: activity(root),
  };
}

/** @param {string} root @returns {Survey['git']} */
function activity(root) {
  const dates = git(root, ['log', '--format=%cs%x09%ae'])?.trim();
  if (!dates) return null;
  const rows = dates.split('\n').map((l) => l.split('\t'));
  /** @type {Map<string, number>} */
  const active = new Map();
  for (const commit of (git(root, ['log', '--since=90.days', '--name-only', '--format=%x00']) ?? '').split('\0')) {
    const seen = new Set(commit.split('\n').filter(Boolean).filter((f) => !SKIP_DIRS.has(f.split('/')[0])).map((f) => f.split('/').slice(0, -1).slice(0, 3).join('/') || '(top level)'));
    for (const p of seen) active.set(p, (active.get(p) ?? 0) + 1);
  }
  return {
    commits: rows.length, first: rows[rows.length - 1][0], last: rows[0][0], authors: new Set(rows.map((r) => r[1])).size,
    active: [...active].map(([path, commits]) => ({ path, commits })).sort((a, b) => b.commits - a.commits).slice(0, 10),
  };
}

const MAX_ROWS = 40;
/** @param {number} n */
const k = (n) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : String(n));

/** @param {Survey} s @returns {string} */
export function formatSurvey(s) {
  /** @type {string[]} */
  const lines = [`existing project: ${s.existing ? 'yes' : 'no (nothing to scan: start from a blank state)'}; ${s.files} files`];
  if (s.languages.length) lines.push(`languages (lines): ${s.languages.slice(0, 8).map((l) => `${l.language} ${k(l.lines)}`).join(', ')}`);
  /** @param {string} title @param {string[]} rows */
  const section = (title, rows) => {
    if (!rows.length) return;
    lines.push('', `${title} (${rows.length}):`, ...rows.slice(0, MAX_ROWS).map((r) => `- ${r}`));
    if (rows.length > MAX_ROWS) lines.push(`- … and ${rows.length - MAX_ROWS} more (--json lists them all)`);
  };
  section('Folders with code', s.folders.map((f) => `${f.path}: ${f.files} files, ${k(f.lines)} lines, ${f.languages.join(' + ')}`));
  section('Manifests', s.manifests);
  section('CI', s.workflows);
  if (s.languages.length) lines.push('', `test files: ${s.tests}`);
  section('Documents', s.docs.map((d) => `${d.file}${d.title ? `: ${d.title}` : ''} (${d.lines} lines${d.open ? `, ${d.open} unchecked items` : ''})`));
  if (s.git) {
    lines.push('', `git: ${s.git.commits} commits from ${s.git.first} to ${s.git.last}, ${s.git.authors} author${s.git.authors === 1 ? '' : 's'}`);
    if (s.git.active.length) lines.push(`busiest in the last 90 days (commits): ${s.git.active.map((a) => `${a.path} ${a.commits}`).join(', ')}`);
  }
  return `${lines.join('\n')}\n`;
}

// ---- what changed since the last look (H2) ----------------------------------------------

export const SCAN_FILE = 'scan.json';

/** @param {string} visionDir @returns {{ commit: string, at: string } | null} */
export function readMark(visionDir) {
  try {
    const m = JSON.parse(readFileSync(join(visionDir, SCAN_FILE), 'utf8'));
    return typeof m.commit === 'string' && /^[0-9a-f]{7,64}$/.test(m.commit) ? m : null;
  } catch {
    return null;
  }
}

/** Remember the commit the map was last checked against. @param {string} root @param {string} visionDir @returns {string | null} */
export function writeMark(root, visionDir) {
  const commit = git(root, ['rev-parse', 'HEAD'])?.trim();
  if (!commit) return null;
  writeFileSync(join(visionDir, SCAN_FILE), `${JSON.stringify({ commit, at: new Date().toISOString() })}\n`);
  return commit;
}

/**
 * The files changed since the mark, by the system node whose `code` holds them. A deeper
 * node wins over the ones above it.
 * @param {string} root @param {ProjectIndex} index
 * @returns {{ since: string, nodes: Map<string, string[]>, docs: Map<string, string[]>, elsewhere: string[] } | null}  `docs`: work nodes by the changed document they link to
 *    null: no mark, or git doesn't know it
 */
export function changedSince(root, index) {
  const mark = readMark(index.visionDir);
  const diff = mark && git(root, ['diff', '--name-only', '-z', mark.commit]);
  if (!mark || diff === null) return null;
  const untracked = git(root, ['ls-files', '-z', '--others', '--exclude-standard']) ?? '';
  const files = [...new Set(`${diff}${untracked}`.split('\0').filter(Boolean))].filter((f) => !f.split('/').some((d) => SKIP_DIRS.has(d))).sort();
  const owners = [...index.nodes.values()].filter((n) => n.graph === 'system' && Array.isArray(n.data.code)).sort((a, b) => b.depth - a.depth)
    .map((n) => ({ id: n.id, globs: /** @type {string[]} */ (n.data.code).map((g) => globToRegExp(String(g))) }));
  /** @type {Map<string, string[]>} */
  const nodes = new Map();
  /** @type {Map<string, string[]>} */
  const docs = new Map();
  /** @type {string[]} */
  const elsewhere = [];
  for (const f of files) {
    const linked = [...index.nodes.values()].filter((n) => Array.isArray(n.data.docs) && n.data.docs.some((d) => String(d).split('#')[0] === f)).map((n) => n.id);
    if (linked.length) docs.set(f, linked);
    const owner = owners.find((o) => o.globs.some((g) => g.test(f)));
    if (owner) nodes.set(owner.id, [...(nodes.get(owner.id) ?? []), f]);
    else if (!linked.length) elsewhere.push(f);
  }
  return { since: mark.at, nodes, docs, elsewhere };
}

/** Is the repo public on GitHub? null: not known (no gh, no remote, offline). @param {string} root @returns {boolean | null} */
export function isPublic(root) {
  if (!existsSync(join(root, '.git')) || !/github\.com/.test(git(root, ['remote', '-v']) ?? '')) return null;
  const r = spawnSync('gh', ['repo', 'view', '--json', 'visibility', '--jq', '.visibility'], { cwd: root, encoding: 'utf8', timeout: 10_000 });
  return r.status === 0 ? r.stdout.trim() === 'PUBLIC' : null;
}
