// @ts-check
/**
 * lint: what in .vision-ide/ has gone stale (VISION §5.2, design §5.5). Validate asks "is
 * the model well-formed?"; lint asks "is it still true?". Findings are advice: they never
 * block anything, and they are shown in the UI.
 *
 * - research-expired: a research note past its `recheck_after` date.
 * - question-stale: a question open for more than 14 days.
 * - decision-orphaned: a decision whose linked nodes are all dropped.
 * - decision-revisit-due: an accepted or declined decision whose revisit trigger has
 *   fired (lib/revisit.js).
 * - code-drift: a `done` system node whose `code:` files changed in commits made after the
 *   last commit that touched its node.md. Setting `reconciled: <today>` on the node (and
 *   committing) marks it as checked against the code.
 */
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { utcYmd } from './ids.js';
import { VISION_DIR } from './project.js';
import { revisitContext, revisitDue } from './revisit.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {{ rule: string, file: string, id: string, message: string }} Finding */
/** @typedef {{ findings: Finding[], notes: string[] }} LintResult */

export const LINT_LIMITS = Object.freeze({ openQuestionDays: 14 });
const DAY_MS = 24 * 60 * 60 * 1000;

/** @param {Date} date @returns {string} yyyy-mm-dd in UTC */
const isoDate = (date) => `${utcYmd(date).slice(0, 4)}-${utcYmd(date).slice(4, 6)}-${utcYmd(date).slice(6)}`;

/**
 * @param {ProjectIndex} index
 * @param {{ now?: Date }} [options]
 * @returns {LintResult}
 */
export function lintProject(index, { now = new Date() } = {}) {
  /** @type {Finding[]} */
  const findings = [];
  /** @type {string[]} */
  const notes = [];
  const today = isoDate(now);
  const revisit = revisitContext(index, now);

  for (const r of index.records.values()) {
    const d = r.data;
    if (r.kind === 'research' && typeof d.recheck_after === 'string' && d.recheck_after < today) {
      findings.push({
        rule: 'research-expired', file: r.file, id: r.id,
        message: `recheck_after ${d.recheck_after} has passed; refresh this note (vision-ide workflow research), or archive it once its nodes are done`,
      });
    }
    if (r.kind === 'question' && d.status === 'open' && typeof d.created === 'string') {
      const days = Math.floor((now.getTime() - Date.parse(d.created)) / DAY_MS);
      if (days > LINT_LIMITS.openQuestionDays) {
        findings.push({ rule: 'question-stale', file: r.file, id: r.id, message: `open for ${days} days; answer it, withdraw it, or drop its node` });
      }
    }
    if (r.kind === 'decision' && d.status !== 'superseded') {
      // Linked either way: the decision lists the node, or the node lists the decision.
      const linked = new Set(Array.isArray(d.nodes) ? d.nodes.filter((n) => typeof n === 'string') : []);
      for (const n of index.nodes.values()) if (Array.isArray(n.data.decisions) && n.data.decisions.includes(r.id)) linked.add(n.id);
      const nodes = [...linked].flatMap((id) => index.nodes.get(id) ?? []);
      if (nodes.length > 0 && nodes.every((n) => n.data.status === 'dropped')) {
        findings.push({
          rule: 'decision-orphaned', file: r.file, id: r.id,
          message: `every node it is linked to is dropped (${nodes.map((n) => n.id).join(', ')}); supersede it if it no longer applies`,
        });
      }
      const due = revisitDue(d, revisit);
      if (due.length) {
        findings.push({
          rule: 'decision-revisit-due', file: r.file, id: r.id,
          message: `its revisit trigger fired (${due.join('; ')}); look at it again with the user: keep it with a new trigger, or supersede it`,
        });
      }
    }
  }

  const done = [...index.nodes.values()].filter((n) => n.data.status === 'done' && Array.isArray(n.data.code) && n.data.code.length > 0);
  if (done.length) checkDrift(index, done, today, findings, notes);

  findings.sort((a, b) => a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule));
  return { findings, notes };
}

/**
 * @param {ProjectIndex} index
 * @param {import('./index.js').IndexedNode[]} nodes  done nodes with `code:` globs
 * @param {string} today
 * @param {Finding[]} findings
 * @param {string[]} notes
 */
function checkDrift(index, nodes, today, findings, notes) {
  const root = dirname(index.visionDir);
  /** @param {string[]} args @returns {{ ok: boolean, out: string }} */
  const git = (args) => {
    const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
    return { ok: r.status === 0, out: (r.stdout ?? '').trim() };
  };
  if (!git(['rev-parse', '--verify', '--quiet', 'HEAD']).ok) {
    notes.push(`code drift was not checked: ${root} is not a git repository with commits`);
    return;
  }
  for (const node of nodes) {
    const nodeFile = `${VISION_DIR}/${node.file}`;
    // An uncommitted change to node.md means someone is updating it right now.
    if (git(['status', '--porcelain', '--', nodeFile]).out) continue;
    const last = git(['log', '-1', '--format=%H', '--', nodeFile]).out;
    if (!last) continue;
    const globs = /** @type {unknown[]} */ (node.data.code).filter((g) => typeof g === 'string').map((g) => `:(glob)${g}`);
    const commits = git(['log', '--format=%h %s', `${last}..HEAD`, '--', ...globs]).out.split('\n').filter(Boolean);
    if (!commits.length) continue;
    const [hash, ...subject] = commits[0].split(' ');
    findings.push({
      rule: 'code-drift', file: node.file, id: node.id,
      message: `its code changed in ${commits.length} commit${commits.length === 1 ? '' : 's'} since this node was last updated `
        + `(latest ${hash} "${subject.join(' ')}"); update the node, or if it still matches, set reconciled: ${today}`,
    });
  }
}

/**
 * Compact text for people and agents.
 * @param {LintResult} result
 * @returns {string}
 */
export function formatLint(result) {
  const lines = result.findings.map((f) => `stale ${f.file} [${f.rule}] ${f.message}`);
  for (const n of result.notes) lines.push(`note: ${n}`);
  const n = result.findings.length;
  lines.push(n ? `lint: ${n} stale item${n === 1 ? '' : 's'}` : 'lint: nothing stale');
  return `${lines.join('\n')}\n`;
}
