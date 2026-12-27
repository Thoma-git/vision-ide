#!/usr/bin/env node
// @ts-check
/**
 * The shipped concern library, for the owner's batch review and the evidence check
 * (docs/plan.md T2.6; G22; design §8.4–8.5).
 *
 *   node scripts/concern-library.mjs table
 *     the library as one markdown table, then what five sample profiles see at init
 *   node scripts/concern-library.mjs evidence [folder…]
 *     every concern's detectors on this repository and the pinned sample repository (or
 *     on the folders given): what each found, and how many concerns got real evidence
 *
 * The sample repository is cloned once into the system's temp folder, at a pinned commit,
 * and never vendored. Its files are only read: no shipped detector runs a command (G21).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shippedConcerns } from '../skills/vision-ide/scripts/lib/concerns.js';
import { counterExample, detectConcern, detectContext, describeDetector, HANDLED_CONFIDENCE } from '../skills/vision-ide/scripts/lib/detectors/index.js';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { rankConcerns } from '../skills/vision-ide/scripts/lib/ranking.js';
import { revisitContext } from '../skills/vision-ide/scripts/lib/revisit.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/concerns.js').Concern} Concern */
/** @typedef {import('../skills/vision-ide/scripts/lib/detectors/index.js').DetectorResult} DetectorResult */
/** @typedef {Record<string, unknown>} Data */

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The sample for the evidence check: a web app with CI, tests and a database (design §8.4). */
const SAMPLE = Object.freeze({
  name: 'umami',
  url: 'https://github.com/umami-software/umami.git',
  commit: '71b7be542490e6b7b342e4cf6873af592fbc1833',
});

/** Profiles the table shows the init suggestions for (design §8.4). */
const PROFILES = Object.freeze({
  'throwaway widget': { ambition: 'throwaway', lifespan: 'days', audience: 'me', data_sensitivity: 'none' },
  'prototype': { ambition: 'prototype', lifespan: 'months', audience: 'team', data_sensitivity: 'personal', platforms: ['web'] },
  'personal tool': { ambition: 'personal-tool', lifespan: 'months', audience: 'me', data_sensitivity: 'none', platforms: ['web'] },
  'production SaaS': { ambition: 'production', lifespan: 'years', audience: 'public', data_sensitivity: 'personal', platforms: ['web'], stack: ['typescript'] },
  'LLM product': { ambition: 'product', lifespan: 'years', audience: 'public', data_sensitivity: 'personal', platforms: ['web'], stack: ['python', 'llm'] },
});

/** @param {unknown} v @returns {v is Data} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v @returns {unknown[]} */
const list = (v) => (Array.isArray(v) ? v : []);
/** @param {string} s @param {number} max */
const clip = (s, max) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
/** @param {string} s  for a markdown table cell */
const cell = (s) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** @param {unknown} match @returns {string} `ambition product/production, audience public` */
function describeMatch(match) {
  if (!isMap(match) || !Object.keys(match).length) return 'every profile';
  return Object.entries(match).map(([dim, values]) => `${dim} ${list(values).join('/')}`).join(', ');
}

/** @param {Concern} c @returns {string} */
function severityText(c) {
  const raised = list(c.data.severity_when).filter(isMap).map((w) => `${w.severity} if ${describeMatch(w.when)}`);
  return [String(c.data.severity), ...raised].join('; ');
}

/** @param {Data} det @returns {string} */
const detectorText = (det) => (det.type === 'code_pattern' && det.expect === 'absent' ? 'code_pattern (finds cases)' : String(det.type));

/** The review table (G22). @param {Concern[]} concerns */
function table(concerns) {
  const out = [
    `# The seed concern library (${concerns.length} concerns)`,
    '',
    '| id | group | severity | applies when | cost now → later | door | raised at | detectors | sources | skip risk |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const c of concerns) {
    const row = [
      c.id,
      String(c.data.group),
      severityText(c),
      describeMatch(c.data.applies_when),
      `${c.data.cost_now} → ${c.data.retrofit_cost}`,
      c.data.reversibility === 'one-way' ? 'one-way' : '',
      list(c.data.when_to_raise).join(', '),
      list(c.data.detectors).filter(isMap).map(detectorText).join(', '),
      list(c.data.sources).join('; '),
      String(c.data.skip_risk),
    ];
    out.push(`| ${row.map((s) => cell(s)).join(' | ')} |`);
  }
  out.push('', '## What each sample profile sees at init (no evidence yet)', '');
  const index = buildIndex(join(tmpdir(), 'vision-ide-no-model', '.vision-ide'));
  for (const [name, profile] of Object.entries(PROFILES)) {
    index.profile = { file: 'project.md', data: profile, body: '' };
    const r = rankConcerns({ concerns, results: new Map(), index, revisit: revisitContext(index), moment: 'init' });
    const shown = r.suggestions.map((s) => `${s.id} (${s.severity}, ${s.score}${s.oneWay ? ', one-way' : ''})`);
    const later = r.more.map((s) => `${s.id} ${s.score}`);
    const about = Object.entries(profile).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join('/') : v}`).join(', ');
    out.push(`- **${name}** (${about}):`,
      `  ${shown.join(', ') || 'nothing'}${later.length ? `; then ${later.join(', ')}` : ''}`);
  }
  return `${out.join('\n')}\n`;
}

/**
 * The pinned sample, cloned on first use into the temp folder (outside this repository).
 * @returns {string} its folder
 */
function sampleRepo() {
  const dir = join(tmpdir(), 'vision-ide-samples', `${SAMPLE.name}-${SAMPLE.commit.slice(0, 12)}`);
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();
  if (existsSync(join(dir, '.git'))) {
    if (git('rev-parse', 'HEAD') === SAMPLE.commit) return dir;
  } else {
    mkdirSync(dir, { recursive: true });
    git('init', '-q');
  }
  process.stderr.write(`cloning ${SAMPLE.url} at ${SAMPLE.commit.slice(0, 12)} into ${dir}\n`);
  git('fetch', '-q', '--depth', '1', SAMPLE.url, SAMPLE.commit);
  git('checkout', '-q', '--detach', 'FETCH_HEAD');
  return dir;
}

/**
 * What a concern's sensors found in one folder, as one table cell; and whether it is real
 * evidence (present or absent, sure enough to count).
 * @param {DetectorResult[]} results
 * @returns {{ text: string, evidence: boolean }}
 */
function finding(results) {
  const sensors = results.filter((r) => r.type !== 'decision_exists' && r.type !== 'reviewer_rubric');
  const sure = sensors.filter((r) => r.state !== 'unknown' && r.confidence >= HANDLED_CONFIDENCE);
  const best = counterExample(sensors) ?? sure.find((r) => r.state === 'present') ?? sure[0] ?? sensors[0];
  if (!best) return { text: 'rubric only', evidence: false };
  const state = best.state === 'unknown' || best.confidence < HANDLED_CONFIDENCE ? `unknown (${best.state} ${best.confidence})` : `**${best.state}** ${best.confidence}`;
  return { text: `${state} ${clip(describeDetector(best), 40)}: ${clip(best.evidence[0] ?? '', 70)}`, evidence: sure.length > 0 };
}

/** @param {Concern[]} concerns @param {string[]} folders */
async function evidence(concerns, folders) {
  const roots = folders.length ? folders.map((f) => ({ name: f, root: resolve(f) })) : [{ name: 'this repository', root: REPO }, { name: `${SAMPLE.name} @ ${SAMPLE.commit.slice(0, 7)}`, root: sampleRepo() }];
  /** @type {Map<string, string[]>} */
  const rows = new Map(concerns.map((c) => [c.id, []]));
  const totals = [];
  for (const { name, root } of roots) {
    const visionDir = join(root, '.vision-ide');
    const ctx = detectContext(visionDir, { index: buildIndex(visionDir), commands: 'cached' });
    let count = 0;
    for (const c of concerns) {
      const found = finding((await detectConcern(c, ctx)).results);
      if (found.evidence) count += 1;
      rows.get(c.id)?.push(found.text);
    }
    totals.push(`${name}: ${count} of ${concerns.length} concerns with evidence (present or absent at confidence ≥ ${HANDLED_CONFIDENCE})`);
  }
  const out = [
    `| concern | ${roots.map((r) => r.name).join(' | ')} |`,
    `|---|${roots.map(() => '---').join('|')}|`,
    ...[...rows].map(([id, cells]) => `| ${id} | ${cells.map(cell).join(' | ')} |`),
    '',
    ...totals.map((t) => `- ${t}`),
  ];
  return `${out.join('\n')}\n`;
}

const [command, ...rest] = process.argv.slice(2);
const concerns = shippedConcerns();
if (command === 'table') process.stdout.write(table(concerns));
else if (command === 'evidence') process.stdout.write(await evidence(concerns, rest));
else {
  process.stderr.write('usage: node scripts/concern-library.mjs table | evidence [folder…]\n');
  process.exitCode = 2;
}

