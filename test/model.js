// @ts-check
// The example project shared by the validate and patch tests: small but complete and valid
// (both graphs 3 levels deep, every record kind, a profile and a workflow). Tests copy it
// with baseModel(), change one thing, and write it out with toFiles().
import assert from 'node:assert/strict';
import { serializeFrontmatterDoc, serializeYamlFile } from '../skills/vision-ide/scripts/lib/yaml-io.js';
import { CONCERN, DECISION, NODE, PROFILE, QUESTION, RESEARCH, WORKFLOW } from '../skills/vision-ide/scripts/lib/schema.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/schema.js').RecordSchema} RecordSchema */
/** @typedef {{ schema: RecordSchema, data: Record<string, any>, body: string }} Entry */
/** @typedef {Record<string, Entry | string>} Model  path → structured entry, or raw file text */

export const T = '2026-12-17T10:00:00Z';
export const DEC = 'd-20261217-k3f9';
export const Q1 = 'q-20261217-x2pd';
export const Q2 = 'q-20261217-aa01';
export const RES = 'r-20261216-9cvb';

// Paths used by the cases below.
export const DESIGN = 'work/design/node.md';
export const SHEET = 'work/design/sheet/node.md';
export const AUTH = 'work/auth/node.md';
export const LOGIN = 'work/auth/login/node.md';
export const TM = 'work/auth/threat-model/node.md';
export const ANIM = 'work/anim-research/node.md';
export const DECF = `decisions/${DEC}-use-signed-cookies.md`;
export const Q1F = `questions/${Q1}-session-storage.md`;
export const Q2F = `questions/${Q2}-rate-limit.md`;
export const RESF = `research/${RES}-animation-libraries.md`;
export const WF = 'workflows/expand-node.yaml';
export const CON = 'concerns/rate-limiting.yaml';

/** @param {Record<string, any>} data @param {string} [body] @returns {Entry} */
export const node = (data, body = '') => ({ schema: NODE, data, body });

export const SMOKE = 'concerns/smoke.yaml';
/**
 * A project concern that checks itself by running a command (G21: it needs approval).
 * @param {string} cmd
 */
export const commandConcern = (cmd) => ({
  schema: CONCERN,
  data: {
    id: 'smoke', title: 'Smoke test', group: 'quality', severity: 'medium', cost_now: 'low', retrofit_cost: 'low', reversibility: 'two-way',
    skip_risk: 'A broken build ships.', when_to_raise: ['review'], detectors: [{ type: 'command_passes', cmd }],
  },
  body: '',
});

/** A small but complete, valid project: both graphs 3 levels deep, records, profile, workflow. */
export function baseModel() {
  /** @type {Model} */
  const m = {
    'project.md': {
      schema: PROFILE,
      data: { ambition: 'product', lifespan: 'years', audience: 'public', team_size: 3, parallel_agents: 2, data_sensitivity: 'personal', platforms: ['web'], stack: ['typescript'] },
      body: '# Invoice app\n\nInvoicing for freelancers.',
    },
    [WF]: {
      schema: WORKFLOW,
      // Steps that name other workflows: they resolve without a reference of their own.
      data: { id: 'expand-node', when: 'user asks to break down a node', steps: [{ id: 'context', do: 'builtin/grill' }, { id: 'propose', do: 'builtin/init' }] },
      body: '',
    },
    // A concern of the project's own (the skill ships none by this id).
    [CON]: {
      schema: CONCERN,
      data: {
        id: 'rate-limiting', title: 'Rate limiting', group: 'security', applies_when: { audience: ['public'] },
        severity: 'medium', severity_when: [{ when: { data_sensitivity: ['personal', 'regulated'] }, severity: 'high' }],
        cost_now: 'low', retrofit_cost: 'medium', reversibility: 'two-way', skip_risk: 'Brute force and scraping go unchecked.',
        when_to_raise: ['init', 'expand', 'review'], sources: ['OWASP ASVS 5.0, V6.3'],
        detectors: [{ type: 'code_pattern', glob: 'src/**/*.ts', pattern: 'rateLimit|express-rate-limit', expect: 'present' }, { type: 'decision_exists' }],
      },
      body: '',
    },
    'system/app/node.md': node({ id: 'app', title: 'App', graph: 'system', status: 'sketched', summary: 'The whole invoicing app.' }),
    'system/app/frontend/node.md': node({ id: 'frontend', title: 'Frontend', graph: 'system', status: 'specified', summary: 'Web UI.', edges: [{ to: 'backend', kind: 'uses' }] }),
    'system/app/backend/node.md': node({ id: 'backend', title: 'Backend', graph: 'system', status: 'specified', summary: 'API server.' }),
    'system/app/backend/auth/node.md': node({
      id: 'backend-auth', title: 'Authentication', graph: 'system', status: 'specified', summary: 'Sessions for every request.',
      edges: [{ to: 'backend-database', kind: 'reads-writes' }], code: ['src/auth/**'], level: 'component', decisions: [DEC],
    }),
    'system/app/backend/database/node.md': node({ id: 'backend-database', title: 'Database', graph: 'system', status: 'specified', summary: 'Postgres.' }),
    [DESIGN]: node({ id: 'design', title: 'Design', graph: 'work', status: 'sketched', summary: 'Look and feel.' }),
    [SHEET]: node({
      id: 'design-sheet', title: 'Design sheet', graph: 'work', status: 'ready', summary: 'Tokens and components.',
      type: 'task', mode: 'hitl', touches: ['frontend'], done_when: [{ cmd: 'npm run lint:tokens' }],
    }),
    'work/design/wireframes/node.md': node({
      id: 'wireframes', title: 'Wireframes', graph: 'work', status: 'done', summary: 'Key screens.',
      type: 'prototype', mode: 'hitl', touches: ['frontend'], done_when: ['owner approved the wireframes'],
    }),
    [AUTH]: node({ id: 'auth', title: 'Auth', graph: 'work', status: 'sketched', summary: 'Login and sessions.', edges: [{ to: 'design', kind: 'depends-on' }] }),
    [LOGIN]: node({
      id: 'auth-login', title: 'Login endpoints', graph: 'work', status: 'ready', summary: 'Login, logout and refresh.',
      type: 'task', mode: 'afk', touches: ['backend-auth', 'backend-database'],
      done_when: ['endpoints pass integration tests', { cmd: 'npm test -- auth' }], decisions: [DEC], questions: [Q2],
    }, 'Use signed cookies.'),
    [TM]: node({ id: 'threat-model', title: 'Threat model', graph: 'work', status: 'fog' }),
    [ANIM]: node({
      id: 'anim-research', title: 'Animation library', graph: 'work', status: 'specified', summary: 'Pick an animation library.',
      type: 'research', mode: 'afk', edges: [{ to: 'design', kind: 'informs' }],
    }),
    [DECF]: {
      schema: DECISION,
      data: {
        id: DEC, title: 'Use signed cookies', status: 'accepted', created: T, source: Q1, chosen: 'Signed cookies',
        nodes: ['backend-auth'], research: [RES], durable: true, revisit: { profile: { ambition: ['production'] }, node_done: 'auth-login' },
      },
      body: 'Stateless; nothing extra to run.',
    },
    [Q1F]: {
      schema: QUESTION,
      data: {
        id: Q1, node: 'backend-auth', status: 'answered', created: T, round: 1, importance: 'decide-carefully', blocking: true,
        template: 'text-options', prompt: 'Where should sessions live?',
        options: [{ key: 'A', label: 'Signed cookies', ratings: { ux: 4, correctness: 4, risk: 2, cost: 1 } }, { key: 'B', label: 'Redis' }],
        recommended: 'A', reason: 'Prototype stage.', answer: { option: 'A', at: T }, decision: DEC,
      },
      body: '',
    },
    [Q2F]: {
      schema: QUESTION,
      data: { id: Q2, node: 'auth-login', status: 'open', created: T, deps: [Q1], blocking: false, template: 'text-options', prompt: 'Rate-limit login?' },
      body: '',
    },
    [RESF]: {
      schema: RESEARCH,
      data: { id: RES, question: 'Which animation library?', created: T, recheck_after: '2027-03-16', sources: [{ url: 'https://motion.dev', title: 'Motion' }], nodes: ['frontend'] },
      body: 'Motion is the common default.',
    },
  };
  return m;
}

/** @param {Model} m @param {string} path @returns {Record<string, any>} */
export function data(m, path) {
  const e = m[path];
  assert.ok(typeof e === 'object', `no structured entry at ${path}`);
  return e.data;
}

/** @param {Model} m @param {string} from @param {string} to */
export function move(m, from, to) {
  m[to] = m[from];
  delete m[from];
}

/** @param {Model} m @returns {Record<string, string>} */
export function toFiles(m) {
  return Object.fromEntries(Object.entries(m).map(([path, e]) => {
    if (typeof e === 'string') return [path, e];
    return [path, e.schema.container === 'yaml' ? serializeYamlFile(e.data, e.schema) : serializeFrontmatterDoc(e.data, e.body, e.schema)];
  }));
}

/** @param {import('../skills/vision-ide/scripts/lib/validate.js').Issue[]} issues */
export const show = (issues) => issues.map((i) => `${i.file} [${i.rule}] ${i.message}`).join('\n') || '(none)';
