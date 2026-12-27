// @ts-check
/**
 * Issues waiting to be woven into the work graph (VISION §19 H4; design §16.2), kept in
 * `.vision-ide/issues.json`, one per line. They come from GitHub (read through the
 * user's own `gh`), unchecked items in documents, comments in the code, and from the agent
 * or a connected tracker (`vi issues add`). Nothing is ever written back to a source.
 *
 * An issue is `new` until it is `mapped` to a node or `dismissed`; both are remembered, so
 * it doesn't come back. A new one that is gone from its source is dropped.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, isDoc, isSource, projectFiles, readText } from './survey.js';

/** @typedef {'new' | 'mapped' | 'dismissed'} IssueStatus */
/** @typedef {{ id: string, source: string, key: string, title: string, status: IssueStatus, url?: string, file?: string, line?: number, detail?: string, node?: string, why?: string }} Issue */
/** @typedef {{ source: string, key: string, title: string, url?: string, file?: string, line?: number, detail?: string }} Found */

export const ISSUES_FILE = 'issues.json';
const MAX_TITLE = 200;
const COMMENT = /(?:\/\/|#|\/\*|^\s*\*|--|<!--|;)\s*(TODO|FIXME|HACK|XXX)\b[:\s(-]*(.*)/;

/** @param {string} source @param {string} key */
const issueId = (source, key) => `i-${createHash('sha1').update(`${source}\0${key}`).digest('hex').slice(0, 8)}`;
/** @param {string} s */
const clean = (s) => s.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);

/** @param {string} visionDir @returns {Issue[]} */
export function readIssues(visionDir) {
  let text;
  try {
    text = readFileSync(join(visionDir, ISSUES_FILE), 'utf8');
  } catch {
    return [];
  }
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error(`${ISSUES_FILE} is not a list`);
  return list;
}

/** @param {string} visionDir @param {Issue[]} issues */
export function writeIssues(visionDir, issues) {
  const sorted = [...issues].sort((a, b) => (a.id < b.id ? -1 : 1));
  const path = join(visionDir, ISSUES_FILE);
  writeFileSync(`${path}.tmp`, sorted.length ? `[\n${sorted.map((i) => JSON.stringify(i)).join(',\n')}\n]\n` : '[]\n');
  renameSync(`${path}.tmp`, path);
}

/** Files whose plain bullets are work too, not only their checkboxes. */
const TODO_FILE = /(^|\/)(todos?|backlog|issues|bugs|known[-_ ]issues)\.\w+$/i;

/** Unchecked items in the project's documents, with the heading above them; in a TODO file, every top-level bullet. @param {string} root @param {string[]} files @returns {Found[]} */
export function docIssues(root, files) {
  /** @type {Found[]} */
  const out = [];
  for (const file of files.filter((f) => isDoc(f) && !f.startsWith('.github/'))) {
    let heading = '';
    let fence = false;
    const todo = TODO_FILE.test(file);
    (readText(root, file) ?? '').split('\n').forEach((line, i) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      if (fence) return;
      heading = /^#+\s+(.+)$/.exec(line)?.[1].trim() ?? heading;
      const bullet = todo ? /^[-*]\s+(?!\[[xX]\])(\S.*)$/.exec(line)?.[1].replace(/^\[ \]\s+/, '') : undefined;
      // In "**What** (when): details" the bold part is the title.
      const item = /^\s*[-*]\s+\[ \]\s+(\S.*)$/.exec(line)?.[1] ?? (bullet && (/^\*\*(.{8,}?)\*\*/.exec(bullet)?.[1] ?? bullet));
      if (item) out.push({ source: 'docs', key: `${file}\0${clean(item)}`, title: clean(item), file, line: i + 1, ...(heading ? { detail: clean(heading) } : {}) });
    });
  }
  return out;
}

/** TODO, FIXME, HACK and XXX comments. @param {string} root @param {string[]} files @returns {Found[]} */
export function codeIssues(root, files) {
  /** @type {Found[]} */
  const out = [];
  for (const file of files.filter(isSource)) {
    (readText(root, file) ?? '').split('\n').forEach((line, i) => {
      if (line.length > 1000) return; // minified
      const m = COMMENT.exec(line);
      const text = m && clean(m[2].replace(/(\*\/|-->)\s*$/, ''));
      if (m && text) out.push({ source: 'code', key: `${file}\0${m[1]} ${text}`, title: `${m[1]}: ${text}`.slice(0, MAX_TITLE), file, line: i + 1 });
    });
  }
  return out;
}

/** @param {string} root @returns {{ found: Found[] } | { note: string }} */
export function githubIssues(root) {
  if (!/github\.com/.test(git(root, ['remote', '-v']) ?? '')) return { note: 'GitHub: this repo has no GitHub remote' };
  const r = spawnSync('gh', ['issue', 'list', '--state', 'open', '--limit', '300', '--json', 'number,title,url,labels'], { cwd: root, encoding: 'utf8', timeout: 30_000 });
  if (r.error) return { note: 'GitHub: not checked (the gh command is not installed)' };
  if (r.status !== 0) return { note: `GitHub: not checked (${clean(r.stderr || 'gh failed')})` };
  return {
    found: JSON.parse(r.stdout).map((/** @type {any} */ i) => ({
      source: 'github', key: String(i.number), title: clean(`#${i.number} ${i.title}`), url: String(i.url),
      ...(i.labels?.length ? { detail: clean(i.labels.map((/** @type {any} */ l) => l.name).join(', ')) } : {}),
    })),
  };
}

/**
 * Bring the list up to date with what was found. Sources that weren't looked at keep theirs.
 * @param {Issue[]} known @param {Found[]} found @param {Set<string>} looked  the sources looked at
 * @returns {{ issues: Issue[], added: Issue[], dropped: number }}
 */
export function mergeIssues(known, found, looked) {
  /** @type {Map<string, Issue>} */
  const byId = new Map(known.map((i) => [i.id, i]));
  const seen = new Set();
  /** @type {Issue[]} */
  const added = [];
  for (const f of found) {
    const id = issueId(f.source, f.key);
    if (seen.has(id)) continue;
    seen.add(id);
    const old = byId.get(id);
    /** @type {Issue} */
    const issue = { id, ...f, status: old?.status ?? 'new', ...(old?.node ? { node: old.node } : {}), ...(old?.why ? { why: old.why } : {}) };
    byId.set(id, issue);
    if (!old) added.push(issue);
  }
  const gone = known.filter((i) => i.status === 'new' && looked.has(i.source) && !seen.has(i.id));
  for (const i of gone) byId.delete(i.id);
  return { issues: [...byId.values()], added, dropped: gone.length };
}

/**
 * Look at every built-in source and store the result.
 * @param {string} root @param {string} visionDir @param {{ github?: boolean }} [options]
 * @returns {{ issues: Issue[], added: Issue[], dropped: number, notes: string[] }}
 */
export function checkIssues(root, visionDir, { github = true } = {}) {
  const files = projectFiles(root);
  const found = [...docIssues(root, files), ...codeIssues(root, files)];
  const looked = new Set(['docs', 'code']);
  /** @type {string[]} */
  const notes = [];
  if (github) {
    const gh = githubIssues(root);
    if ('note' in gh) notes.push(gh.note);
    else {
      found.push(...gh.found);
      looked.add('github');
    }
  }
  const merged = mergeIssues(readIssues(visionDir), found, looked);
  writeIssues(visionDir, merged.issues);
  return { ...merged, notes };
}

/**
 * Mark issues as mapped or dismissed (or new again).
 * @param {string} visionDir @param {string[]} ids @param {{ status: IssueStatus, node?: string, why?: string }} change
 * @returns {string[]} ids that don't exist; when there are any, nothing is changed
 */
export function markIssues(visionDir, ids, { status, node, why }) {
  const issues = readIssues(visionDir);
  const unknown = ids.filter((id) => !issues.some((i) => i.id === id));
  if (unknown.length) return unknown;
  writeIssues(visionDir, issues.map((i) => {
    if (!ids.includes(i.id)) return i;
    const { node: _n, why: _w, ...rest } = i;
    return { ...rest, status, ...(node ? { node } : {}), ...(why ? { why } : {}) };
  }));
  return [];
}

/**
 * New issues, grouped by the place they are from and in its order: steps of one plan stand
 * together, so they can be handled together (`--from <file>`).
 * @param {Issue[]} issues @param {number} [max] @returns {string}
 */
export function formatIssues(issues, max = 60) {
  const fresh = issues.filter((i) => i.status === 'new');
  const lines = [`${fresh.length} new, ${issues.filter((i) => i.status === 'mapped').length} in the work graph, ${issues.filter((i) => i.status === 'dismissed').length} dismissed`];
  /** @type {Map<string, Issue[]>} */
  const groups = new Map();
  for (const i of fresh) groups.set(i.file ?? i.source, [...(groups.get(i.file ?? i.source) ?? []), i]);
  let left = max;
  for (const [from, list] of groups) {
    if (left <= 0) break;
    lines.push(`${from} (${list.length})`);
    for (const i of list.sort((a, b) => (a.line ?? 0) - (b.line ?? 0)).slice(0, left)) {
      const title = i.title.length > 140 ? `${i.title.slice(0, 139)}…` : i.title;
      lines.push(`  ${i.id} ${title}${i.detail ? ` (${i.detail})` : ''}${i.url ? ` · ${i.url}` : i.line ? ` :${i.line}` : ''}`);
    }
    left -= list.length;
  }
  if (fresh.length > max) lines.push(`… and ${fresh.length - max} more (--all lists them)`);
  return `${lines.join('\n')}\n`;
}
