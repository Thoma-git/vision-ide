// @ts-check
// T2.5 acceptance (docs/plan.md; design §8.3–8.4): the two calibration profiles on a
// fixture library (the real one comes in T2.6): a throwaway widget gets at most 2
// suggestions, a production SaaS gets the one-way doors first; one test per reason a
// concern is dropped; a fired revisit trigger brings a concern back with the old reason;
// five suggestions print in about 1,500 characters or less (G10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { commandHash, writeApprovals } from '../skills/vision-ide/scripts/lib/approvals.js';
import { buildIndex } from '../skills/vision-ide/scripts/lib/index.js';
import { formatRanking, lenses, rankConcerns, suggestionFacts } from '../skills/vision-ide/scripts/lib/ranking.js';
import { revisitContext } from '../skills/vision-ide/scripts/lib/revisit.js';
import { DECISION, PROFILE, QUESTION } from '../skills/vision-ide/scripts/lib/schema.js';
import { makeVisionDir } from './helpers.js';
import { baseModel, commandConcern, data, node, SMOKE, T, toFiles } from './model.js';
import { cli } from './server-helpers.js';

/** @typedef {import('../skills/vision-ide/scripts/lib/concerns.js').Concern} Concern */
/** @typedef {import('../skills/vision-ide/scripts/lib/detectors/index.js').DetectorResult} DetectorResult */
/** @typedef {ReturnType<typeof baseModel>} Model */

/**
 * @param {string} id @param {Record<string, unknown>} over
 * @returns {Concern}
 */
const concern = (id, over) => ({
  id, source: 'shipped', file: `concerns/${id}.yaml`,
  data: {
    id, title: id, group: 'security', severity: 'medium', cost_now: 'low', retrofit_cost: 'medium', reversibility: 'two-way',
    skip_risk: `Skipping ${id} costs more later.`, when_to_raise: ['init', 'review'], ...over,
  },
});

const LATER = ['prototype', 'personal-tool', 'product', 'production'];
/** A small library shaped like the seed one (VISION §4.4): two concerns for every project, the rest by stage. */
const LIBRARY = [
  concern('no-committed-secrets', { severity: 'high', reversibility: 'one-way', retrofit_cost: 'high', skip_risk: 'A key pushed once stays in the history and is scraped within minutes.' }),
  concern('no-real-personal-data', { skip_risk: 'Real customer data in a toy app leaks with the first shared link.' }),
  concern('auth-tenancy', {
    applies_when: { ambition: ['product', 'production'], audience: ['team', 'public'] }, severity: 'high', reversibility: 'one-way',
    cost_now: 'medium', retrofit_cost: 'high', skip_risk: 'Adding tenants later means touching every query and every cache key.',
  }),
  concern('data-model-migrations', {
    group: 'quality', applies_when: { ambition: ['personal-tool', 'product', 'production'] }, severity_when: [{ when: { ambition: ['production'] }, severity: 'high' }],
    reversibility: 'one-way', cost_now: 'medium', retrofit_cost: 'high', skip_risk: 'Hand-edited schemas drift between machines and break deploys.',
  }),
  concern('input-validation', {
    applies_when: { ambition: ['product', 'production'] }, severity_when: [{ when: { audience: ['public'] }, severity: 'critical' }],
    skip_risk: 'Unchecked input is the first thing attackers try.',
  }),
  concern('backups', {
    group: 'delivery', applies_when: { ambition: ['product', 'production'], data_sensitivity: ['personal', 'regulated'] }, severity: 'high',
    retrofit_cost: 'high', skip_risk: 'Without tested restores, one bad migration loses customer data for good.',
  }),
  concern('ci-with-tests', { group: 'quality', applies_when: { ambition: LATER }, skip_risk: 'Changes break things nobody notices until users do.' }),
  concern('dependency-vetting', { applies_when: { ambition: LATER }, retrofit_cost: 'low', skip_risk: "A hallucinated package name installs someone else's code." }),
  concern('e2e-tests', {
    group: 'quality', applies_when: { ambition: ['product', 'production'] }, severity: 'low', severity_when: [{ when: { ambition: ['production'] }, severity: 'high' }],
    cost_now: 'medium', when_to_raise: ['review'], skip_risk: 'Broken user flows ship unnoticed.',
  }),
  concern('design-tokens', {
    group: 'ux', applies_when: { ambition: ['product', 'production'], platforms: ['web'] }, severity: 'low', reversibility: 'one-way',
    skip_risk: 'Hard-coded colours and sizes make every redesign a rewrite.',
  }),
];

const THROWAWAY = { ambition: 'throwaway', lifespan: 'days', audience: 'me', data_sensitivity: 'none' };
const SAAS = { ambition: 'production', lifespan: 'years', audience: 'public', data_sensitivity: 'personal', platforms: ['web'], stack: ['typescript'] };

/**
 * The base model with a profile and changes, as an index.
 * @param {import('node:test').TestContext} t
 * @param {Record<string, unknown>} profile
 * @param {(m: Model) => void} [change]
 */
function model(t, profile, change) {
  const m = baseModel();
  m['project.md'] = { schema: PROFILE, data: profile, body: '' };
  change?.(m);
  const index = buildIndex(makeVisionDir(t, toFiles(m)));
  return { index, revisit: revisitContext(index, new Date(T)) };
}

/**
 * @param {ReturnType<typeof model>} at
 * @param {{ moment?: string, node?: string, results?: Map<string, DetectorResult[]>, concerns?: Concern[] }} [options]
 */
const rank = (at, { moment, node, results = new Map(), concerns = LIBRARY } = {}) => rankConcerns({ concerns, results, ...at, moment, node });

/** @param {string} id @param {string} status @param {Record<string, unknown>} [extra] @param {string} [body] */
const decision = (id, status, extra = {}, body = '') => (/** @type {Model} */ m) => {
  m[`decisions/${id}-x.md`] = { schema: DECISION, data: { id, title: `${status} ${extra.concerns}`, status, created: T, ...extra }, body };
};

/** @param {string} type @param {string} state @param {number} confidence @param {string} evidence @returns {DetectorResult} */
const result = (type, state, confidence, evidence) => ({ type, state: /** @type {any} */ (state), confidence, evidence: [evidence] });

test('calibration: a throwaway widget gets at most two suggestions', (t) => {
  const r = rank(model(t, THROWAWAY), { moment: 'init' });
  assert.deepEqual(r.suggestions.map((s) => s.id), ['no-committed-secrets', 'no-real-personal-data']);
  assert.deepEqual(r.more, []);
  assert.equal(r.dropped.filter((d) => d.reason === 'not-applicable').length, 8);
});

test('calibration: a production SaaS gets the one-way doors first, then the highest scores', (t) => {
  const r = rank(model(t, SAAS), { moment: 'init' });
  assert.deepEqual(r.suggestions.map((s) => [s.id, s.severity, s.score, s.oneWay]), [
    ['no-committed-secrets', 'high', 22.5, true],
    ['auth-tenancy', 'high', 11.25, true],
    ['data-model-migrations', 'high', 11.25, true], // raised to high at production
    ['design-tokens', 'low', 5, true],
    ['backups', 'high', 22.5, false],
  ]);
  assert.deepEqual(r.more.map((s) => [s.id, s.score]), [['input-validation', 20], ['ci-with-tests', 10], ['no-real-personal-data', 10], ['dependency-vetting', 5]]);
  assert.deepEqual(r.dropped, [{ id: 'e2e-tests', reason: 'not-now', detail: 'raised at review' }]);
  // Without a moment, every concern that applies to the profile counts.
  assert.equal(rank(model(t, SAAS)).more.length, 5);
});

test('ties go to the concern with more absent evidence', (t) => {
  const at = model(t, SAAS);
  const results = new Map([['ci-with-tests', [result('ci_step', 'unknown', 0, 'needs approval')]], ['no-real-personal-data', [result('file_exists', 'absent', 0.9, 'nothing matches fixtures/**')]]]);
  const r = rank(at, { moment: 'init', results });
  assert.deepEqual(r.more.slice(1, 3).map((s) => [s.id, s.absent]), [['no-real-personal-data', 1], ['ci-with-tests', 0]]);
});

test('each reason a concern is not raised', (t) => {
  const at = model(t, SAAS, (m) => {
    decision('d-20261201-aaaa', 'accepted', { concerns: ['auth-tenancy'] })(m);
    decision('d-20261201-bbbb', 'declined', { concerns: ['design-tokens'], revisit: { date: '2027-06-01' } }, 'Not before launch.')(m);
    decision('d-20261201-cccc', 'superseded', { concerns: ['backups'], superseded_by: 'd-20261201-aaaa' })(m);
    m['work/backups/node.md'] = node({ id: 'backup-plan', title: 'Backup plan', graph: 'work', status: 'out-of-scope', tags: ['input-validation'] });
  });
  const results = new Map([
    ['ci-with-tests', [result('decision_exists', 'absent', 1, 'no decision lists ci-with-tests'), result('ci_step', 'present', 0.9, '.github/workflows/ci.yml:4: npm test')]],
    ['dependency-vetting', [result('code_pattern', 'present', 0.5, 'no file matches lockfile'), result('reviewer_rubric', 'unknown', 0, 'the agent judges this in review')]],
  ]);
  const r = rank(at, { moment: 'init', results });
  const why = Object.fromEntries(r.dropped.map((d) => [d.id, `${d.reason}: ${d.detail}`]));
  assert.deepEqual(why, {
    'auth-tenancy': 'handled: accepted in d-20261201-aaaa',
    'design-tokens': 'declined: declined in d-20261201-bbbb',
    'input-validation': 'out-of-scope: node backup-plan is out of scope',
    'ci-with-tests': 'handled: ci_step: .github/workflows/ci.yml:4: npm test',
    'e2e-tests': 'not-now: raised at review',
  });
  const ids = [...r.suggestions, ...r.more].map((s) => s.id);
  assert.ok(ids.includes('backups'), 'a superseded decision handles nothing');
  assert.ok(ids.includes('dependency-vetting'), 'neither a weak sensor nor a rubric handles a concern');
});

test('a fired revisit trigger brings the concern back with the old reason', (t) => {
  /** @param {string} date */
  const declined = (date) => decision('d-20261201-dddd', 'declined', { concerns: ['backups'], revisit: { date } }, '\nNo customers yet; backups later.\n\nThe provider snapshots daily.');
  const before = rank(model(t, SAAS, declined('2027-06-01')), { moment: 'init' });
  assert.deepEqual(before.dropped.find((d) => d.id === 'backups'), { id: 'backups', reason: 'declined', detail: 'declined in d-20261201-dddd', decision: 'd-20261201-dddd' });

  const after = rank(model(t, SAAS, declined('2026-12-01')), { moment: 'init' });
  const back = [...after.suggestions, ...after.more].find((s) => s.id === 'backups');
  assert.deepEqual(back?.back, { decision: 'd-20261201-dddd', status: 'declined', reason: 'No customers yet; backups later.', why: ['2026-12-01 has come'] });
  assert.match(formatRanking(after, { moment: 'init' }), /\. backups \(high, score 22\.5\): BACK: declined in d-20261201-dddd \("No customers yet; backups later\."\); 2026-12-01 has come\. Without/);
});

test('with a node, only decisions for the whole project, that node or its ancestors count', (t) => {
  const at = model(t, SAAS, (m) => {
    decision('d-20261201-eeee', 'accepted', { concerns: ['input-validation'], nodes: ['backend'] })(m);
    decision('d-20261201-ffff', 'declined', { concerns: ['backups'], nodes: ['backend-database'] })(m);
    data(m, 'system/app/frontend/node.md').decisions = ['d-20261201-ffff'];
    decision('d-20261201-gggg', 'accepted', { concerns: ['ci-with-tests'] })(m);
  });
  /** @param {string} [node] */
  const raised = (node) => {
    const r = rank(at, { moment: 'init', node });
    return [...r.suggestions, ...r.more].map((s) => s.id).filter((id) => ['input-validation', 'backups', 'ci-with-tests'].includes(id));
  };
  assert.deepEqual(raised(), [], 'without a node, any decision counts');
  assert.deepEqual(raised('backend-auth'), ['backups'], 'the decision on backend (an ancestor) covers it; the one on the database does not');
  assert.deepEqual(raised('frontend'), ['input-validation'], 'a node that lists the decision is covered too');
});

test('five suggestions print in about 1,500 characters; each line has what the agent needs', (t) => {
  const evidence = new Map(LIBRARY.map((c) => [c.id, [result('code_pattern', 'absent', 0.6, `no line of 42 files matching src/**/*.{ts,tsx} matches /${c.id.replace(/-/g, '|')}/`)]]));
  const r = rank(model(t, { ...SAAS, ambition: 'product' }), { moment: 'init', results: evidence });
  const text = formatRanking(r, { moment: 'init' });
  assert.equal(r.suggestions.length, 5);
  assert.ok(text.length <= 1500, `${text.length} characters:\n${text}`);
  const lines = text.trimEnd().split('\n');
  assert.equal(lines[0], 'Concerns to raise (moment init): 5 of 9');
  assert.match(lines[1], /^1\. no-committed-secrets \(high, score 22\.5, one-way\): A key pushed once stays in the history and is scraped within minutes\. Seen: absent: no line of 42 files/);
  assert.match(text, /^\d\. data-model-migrations \(medium, score 7\.5, one-way\): .* A no returns when ambition is production\.$/m);
  assert.equal(lines.at(-1), 'Not raised: 1 not at this moment.');
  assert.equal(formatRanking({ suggestions: [], more: [], dropped: [] }, {}), 'Nothing to raise.\n');
});

test('suggestionFacts: what a card shows, only for concerns with an open question', (t) => {
  const at = model(t, SAAS, (m) => {
    m['questions/q-20261217-aaaa-backups.md'] = { schema: QUESTION, data: { id: 'q-20261217-aaaa', status: 'open', created: T, source: 'concern:backups', template: 'text-options', prompt: 'Backups?' }, body: '' };
    decision('d-20261201-hhhh', 'declined', { concerns: ['backups'], revisit: { date: '2026-12-02' } })(m);
  });
  const facts = suggestionFacts(LIBRARY, at.index, at.revisit);
  assert.deepEqual(Object.keys(facts), ['backups']);
  assert.equal(facts.backups.skip_risk, LIBRARY.find((c) => c.id === 'backups')?.data.skip_risk);
  assert.deepEqual([facts.backups.back?.decision, facts.backups.back?.why], ['d-20261201-hhhh', ['2026-12-02 has come']]);
});

test('lenses: the nodes tagged with a concern or its group, and those its decisions are about', (t) => {
  const at = model(t, SAAS, (m) => {
    data(m, 'system/app/backend/auth/node.md').tags = ['security'];
    data(m, 'work/auth/node.md').tags = ['backups'];
    decision('d-20261201-hhhh', 'accepted', { concerns: ['backups'], nodes: ['backend-database'] })(m);
  });
  const l = lenses(LIBRARY.filter((c) => ['backups', 'auth-tenancy', 'ci-with-tests'].includes(c.id)), at.index, at.revisit);
  assert.deepEqual(l, {
    'auth-tenancy': [{ node: 'backend-auth', tagged: true, decisions: [] }],
    backups: [{ node: 'auth', tagged: true, decisions: [] }, { node: 'backend-database', tagged: false, decisions: ['d-20261201-hhhh'] }],
  });
});

/**
 * The base model at the explore stage, so the shipped library adds only its two concerns
 * for every project (no committed secrets, no real personal data) to the model's own.
 */
function exploring() {
  const m = baseModel();
  data(m, 'project.md').ambition = 'throwaway';
  return m;
}

test('vi concerns: the ranked list, JSON for the UI, and a pointer to init without a profile', (t) => {
  const m = exploring();
  const visionDir = makeVisionDir(t, toFiles(m));
  const root = dirname(visionDir);
  let r = cli('concerns', '--dir', root);
  assert.equal(r.status, 0, r.stderr);
  // two lines each: the risk and the evidence; then the ratings of doing it now and the first source
  assert.match(r.stdout, /^Concerns to raise: 3\n1\. no-committed-secrets \(high, score 22\.5, one-way\): .*\n {3}now: ux 3, correctness 3, risk 1, cost 1 · OWASP ASVS 5\.0: V13\.3 Secret Management \(\+2\)\n2\. no-real-personal-data \(high, score 22\.5\): .*\n {3}now: .*\n3\. rate-limiting \(high, score 15\): Brute force and scraping go unchecked\. Seen: absent: no file matches src\/\*\*\/\*\.ts\. A no doesn't come back on its own\.\n {3}OWASP ASVS 5\.0, V6\.3\nNot raised: 25 not for this profile\.\n$/);

  const json = JSON.parse(cli('concerns', '--json', '--moment', 'expand', '--dir', root).stdout);
  assert.deepEqual(Object.keys(json), ['profile', 'moment', 'node', 'suggestions', 'more', 'dropped', 'lenses']);
  const s = json.suggestions[0];
  assert.deepEqual([s.id, s.sources, s.ratings, s.results.map((/** @type {any} */ x) => x.type)], ['rate-limiting', ['OWASP ASVS 5.0, V6.3'], null, ['code_pattern']]);

  assert.match(cli('concerns', '--moment', 'later', '--dir', root).stderr, /--moment is one of init, profile-change, expand/);
  assert.match(cli('concerns', '--node', 'nope', '--dir', root).stderr, /there is no node "nope"/);
  rmSync(join(visionDir, 'project.md'));
  r = cli('concerns', '--dir', root);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'No profile yet, and which concerns matter depends on it: run vision-ide workflow init, which sets it up.\n');
});

test('vi concerns uses the last result of an approved command instead of running it again', (t) => {
  const cmd = 'node -e "require(\'fs\').appendFileSync(\'runs.txt\', \'x\')"';
  const m = exploring();
  m[SMOKE] = commandConcern(cmd);
  const visionDir = makeVisionDir(t, toFiles(m));
  const root = dirname(visionDir);
  const runs = () => (existsSync(join(root, 'runs.txt')) ? readFileSync(join(root, 'runs.txt'), 'utf8').length : 0);
  writeApprovals(visionDir, [{ cmd, hash: commandHash(cmd), concern: 'smoke', file: `.vision-ide/${SMOKE}`, timeout: 60 }], new Date(T));

  assert.match(cli('concerns', '--dir', root).stdout, /smoke \(medium, score 5\): A broken build ships\. Seen: unknown: approved, not run yet \(vision-ide detect smoke runs it\)\./);
  assert.equal(runs(), 0);
  assert.match(cli('detect', 'smoke', '--dir', root).stdout, /handled: yes/);
  assert.equal(runs(), 1);
  const r = cli('concerns', '--json', '--dir', root);
  assert.equal(runs(), 1, 'not run again');
  const smoke = JSON.parse(r.stdout).dropped.find((/** @type {any} */ d) => d.id === 'smoke');
  assert.equal(smoke.reason, 'handled');
  assert.match(smoke.detail, /^command_passes: exit 0 in [\d.]+ s$/, 'handled by the result vi detect kept');
});
