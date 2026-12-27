// @ts-check
// T0.9 acceptance (docs/plan.md), in a real (headless) browser: a sent chat message
// appears in `pending`, a `say` reply appears on the page, and stopping the listener shows
// the offline banner. Also: the outline, the terminal banner, history after a reload, the
// lost-connection banner, and no script errors or CSP violations on the way.
// T1.2: the graphs: drawn, opened in place, drilled into, with stubs and the way back.
// T2.4: the page shows a command waiting for approval, and approving it works (G21).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findChrome, launchChrome } from './browser.js';
import { DECISION, QUESTION } from '../skills/vision-ide/scripts/lib/schema.js';
import { nodeMd } from './helpers.js';
import { baseModel, commandConcern, data, DEC, DECF, SMOKE, T, toFiles } from './model.js';
import { agent, CLI, cli, post, serve, startListen, waitFor } from './server-helpers.js';

const chrome = findChrome();
const skip = chrome ? false : 'no Chrome or Chromium found (set VISION_IDE_CHROME to run the page tests)';

/** @param {string} id */
const shown = (id) => `!document.getElementById(${JSON.stringify(id)}).hidden`;
const STATUS = "document.getElementById('agent-status').dataset.status";

test('the page: chat to pending, say to the page, offline and terminal banners', { skip }, async (t) => {
  const { root, info } = serve(t);
  const listen = startListen(t, root);
  await waitFor(async () => (await agent(info)).listeners === 1, 3000, 'the listener');
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(info.url);

  // The outline shows both graphs, and the agent is waiting.
  await page.until(`${STATUS} === 'waiting'`);
  await page.until("document.querySelectorAll('button.node').length === 12");
  assert.match(await page.evaluate("document.getElementById('outline-system').textContent"), /Authentication.*backend-auth/);
  assert.match(await page.evaluate("document.getElementById('outline-work').textContent"), /Login endpoints.*auth-login.*1 open question/);
  assert.equal(await page.evaluate(shown('banner-offline')), false);

  // A message about a node, sent from the page, is in `pending` and wakes the agent.
  await page.evaluate(`document.querySelector('button.node[data-id="auth"]').click()`);
  assert.equal(await page.evaluate("document.getElementById('context-node').textContent"), 'Auth (auth)');
  await page.evaluate(`(() => {
    document.getElementById('input').value = 'Hello from the browser';
    document.getElementById('composer').requestSubmit();
  })()`);
  await waitFor(() => listen.lines().length === 1, 3000, 'the wake line');
  assert.equal(cli('pending', '--dir', root).stdout, '#1 chat @auth: "Hello from the browser"\nwhen handled: vision-ide ack 1\n');
  await page.until(`${STATUS} === 'working'`);
  const WAITS = "(document.querySelector('.msg-user .waits')?.textContent ?? '')";
  await page.until(`${WAITS} === 'with the agent'`);
  assert.equal(await page.evaluate("document.querySelector('.msg-user .link').textContent"), 'Auth');
  assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.msg-user p')).borderTopWidth"), '0px', 'a message, not a button');
  assert.equal(await page.evaluate("document.querySelectorAll('.msg-user').length"), 1, 'shown once, though it came back on the stream too');

  // A `say` reply appears, rendered as markdown (tables too); HTML in it stays text.
  const reply = '**Passkeys** fit. <img src=x onerror="document.title=1">\n\n| Option | Cost |\n|---|--:|\n| passkeys | 2 |'
    + '\n\n4. four\n7. seven\n\n*see **this** now*';
  assert.equal(cli('say', '--dir', root, '--node', 'auth', reply).status, 0);
  await page.until("document.querySelector('.msg-agent strong')?.textContent === 'Passkeys'");
  assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.msg-agent th, .msg-agent td')].map((c) => c.textContent + (c.className ? '/' + c.className : ''))"),
    ['Option', 'Cost/align-right', 'passkeys', '2/align-right']);
  assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.msg-agent ol li')].map((li) => li.value)"), [4, 7]);
  assert.equal(await page.evaluate("document.querySelector('.msg-agent em strong')?.textContent"), 'this');
  assert.equal(await page.evaluate("document.querySelectorAll('#messages img').length"), 0);
  assert.match(await page.evaluate("document.querySelector('.msg-agent').textContent"), /<img src=x onerror="document.title=1">/);
  cli('ack', '1', '--dir', root);
  await page.until(`${STATUS} === 'waiting' && ${WAITS} === ''`);

  // Stopping the listener shows the offline banner.
  listen.child.kill('SIGTERM');
  await page.until(`${shown('banner-offline')} && ${STATUS} === 'offline'`);

  // A Notification hook shows the terminal banner.
  const input = JSON.stringify({ message: 'Claude needs your permission to use Bash', cwd: root });
  assert.equal(spawnSync(process.execPath, [CLI, 'notify', '--hook'], { input }).status, 0);
  await page.until(`${shown('banner-terminal')} && document.getElementById('banner-terminal-message').textContent === 'Claude needs your permission to use Bash'`);

  // A change to the files shows up in the outline.
  await post(info, { type: 'node-rename', node: 'auth', payload: { title: 'Authentication work' } });
  await page.until("document.getElementById('outline-work').textContent.includes('Authentication work')");

  // After a reload, the chat history is back.
  await page.open(info.url);
  await page.until("document.querySelectorAll('#messages .msg').length === 2");

  // Stopping the server shows the lost-connection banner.
  cli('stop', '--dir', root);
  await page.until(shown('banner-connection'), 5000);

  // Once the server is gone, the stream's retries are refused: expected, and the only problems allowed.
  assert.deepEqual(page.problems.filter((p) => !/ERR_CONNECTION_REFUSED/.test(p)), []);
});

test('the graphs: open in place, drill in, follow a stub, and the way back, by mouse and keyboard', { skip }, async (t) => {
  /** @param {string} id @param {string} title @param {string[]} [deps] */
  const work = (id, title, deps = []) => nodeMd({ id, title, graph: 'work', status: 'sketched', summary: 'A step.', type: 'task', mode: 'afk', edges: deps.map((to) => ({ to, kind: 'depends-on' })) });
  const { info } = serve(t, {
    ...toFiles(baseModel()),
    'work/ship/node.md': work('ship', 'Ship <b>it</b>', ['auth', 'auth-login']),
  });
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(info.url);

  /** The nodes drawn. */
  const NODES = "[...document.querySelectorAll('.g-node')].map((g) => g.dataset.id).join(' ')";
  /** @param {string} id @param {string} [part] */
  const at = (id, part = '.g-main') => `document.querySelector('.g-node[data-id="${id}"] > ${part}')`;
  /** @param {string} target */
  const click = (target) => page.evaluate(`${target}.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  const CRUMBS = "[...document.querySelectorAll('#crumbs li')].map((li) => li.textContent).join(' / ')";

  // The system map comes first; opening a node keeps its element, so it can glide.
  await page.until(`${NODES} === 'app'`);
  await page.evaluate(`window.kept = ${at('app')}.parentNode`);
  await click(at('app', '.g-toggle'));
  await page.until(`${NODES} === 'app backend frontend'`);
  assert.equal(await page.evaluate(`window.kept === ${at('app')}.parentNode && ${at('app', '.g-toggle')}.getAttribute('aria-expanded') === 'true'`), true);
  await page.until(`(() => { const a = ${at('app')}.getBoundingClientRect(), b = ${at('backend')}.getBoundingClientRect(); return b.left > a.left && b.right < a.right && b.top > a.top && b.bottom < a.bottom; })()`);

  // The work graph: statuses are computed, lines flow from what comes first, titles are text.
  await page.evaluate("document.querySelector('.tabs a[data-view=work]').click()");
  await page.until(`${NODES} === 'anim-research auth design ship'`);
  assert.equal(await page.evaluate(`${at('auth')}.querySelector('.meta').textContent`), 'blocked · 2 parts');
  assert.equal(await page.evaluate(`${at('ship')}.querySelector('.name').textContent`), 'Ship <b>it</b>');
  assert.equal(await page.evaluate("document.querySelectorAll('.g-edge[data-source=design][data-target=auth]').length"), 1);

  // A line says what it stands for, and what it covers.
  await click("document.querySelector('.g-edge[data-source=auth][data-target=ship]')");
  assert.equal(await page.evaluate("[...document.querySelectorAll('#graph-edges li')].map((li) => li.textContent).join('; ')"),
    'Ship <b>it</b> depends on Auth; Ship <b>it</b> depends on Login endpoints');

  // Selecting a node attaches it to the next message, in every view.
  await page.evaluate(`${at('auth')}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  assert.equal(await page.evaluate("document.getElementById('context-node').textContent"), 'Auth (auth)');
  assert.equal(await page.evaluate("document.querySelector('button.node[data-id=auth]').getAttribute('aria-pressed')"), 'true');

  // Drilling in: the breadcrumb takes the focus, the root's own edges are named above.
  await click(at('auth', '.g-drill'));
  await page.until(`${NODES} === 'auth-login threat-model'`);
  assert.equal(await page.evaluate(CRUMBS), 'Work graph / Auth');
  await page.until("document.activeElement?.textContent === 'Auth'");
  assert.equal(await page.evaluate("document.getElementById('graph-around').textContent"), 'All of Auth: depends on Design; Ship <b>it</b> depends on it');

  // A stub leads to the node outside, on its own level.
  await click("document.querySelector('.g-border[data-other=ship]')");
  await page.until(`${NODES} === 'anim-research auth design ship' && document.activeElement === ${at('ship')}`);
  await page.evaluate('history.back()');
  await page.until(`${NODES} === 'auth-login threat-model'`);

  // A change to the files is drawn at once; an address without a node shows the whole graph.
  await post(info, { type: 'node-rename', node: 'threat-model', payload: { title: 'Threats' } });
  await page.until(`${at('threat-model')}.querySelector('.name').textContent === 'Threats'`);
  await page.evaluate("location.hash = 'work/gone'");
  await page.until(`${NODES} === 'anim-research auth design ship'`);
  assert.equal(await page.evaluate(CRUMBS), 'Work graph');
  assert.deepEqual(page.problems, []);
});

test('the work graph: chains fold and unfold, and whose turn it is and the critical path stand out', { skip }, async (t) => {
  /** @param {string} id @param {string} status @param {string[]} [deps] */
  const work = (id, status, deps = []) => nodeMd({ id, title: `Step ${id}`, graph: 'work', status, summary: 'A step.', type: 'task', ...(status === 'ready' ? { stage: 'plan' } : {}), touches: ['app'], done_when: ['it works'], edges: deps.map((to) => ({ to, kind: 'depends-on' })) });
  const { info } = serve(t, {
    'system/app/node.md': nodeMd({ id: 'app', title: 'App', graph: 'system', status: 'sketched', summary: 'The app.' }),
    'work/a/node.md': work('a', 'done'), 'work/b/node.md': work('b', 'ready', ['a']), 'work/c/node.md': work('c', 'ready', ['b']),
    'work/side/node.md': work('side', 'ready'),
    'work/end/node.md': nodeMd({ id: 'end', title: 'End', graph: 'work', status: 'sketched', summary: 'The end.', edges: [{ to: 'c', kind: 'depends-on' }, { to: 'side', kind: 'depends-on' }] }),
    'work/end/x/node.md': work('x', 'ready'), 'work/end/y/node.md': work('y', 'done'), 'work/end/z/node.md': work('z', 'fog', ['x']),
  });
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(`${info.url}#work`);
  const NODES = "[...document.querySelectorAll('.g-node')].map((g) => g.dataset.id).join(' ')";
  /** @param {string} name */
  const marked = (name) => page.evaluate(`[...document.querySelectorAll('.g-node.${name}')].map((g) => g.dataset.id).join(' ')`);
  /** @param {string} target */
  const click = (target) => page.evaluate(`document.querySelector('${target}').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  const STROKE = "getComputedStyle(document.querySelector('.g-node[data-id=end] > .box')).strokeWidth";

  await page.evaluate("location.hash = 'work'");
  await page.until(`${NODES} === 'chain:a end side'`);
  assert.equal(await page.evaluate("document.querySelector('.g-node.chain .name').textContent"), 'Step a … Step c');
  assert.equal(await page.evaluate("document.querySelector('.g-node.chain .meta').textContent"), '3 steps · 1 finished · ready');
  const AGENT = "[...document.querySelectorAll('.g-node[data-turn=agent]')].map((g) => g.dataset.id).join(' ')";
  assert.equal(await page.evaluate(AGENT), 'chain:a side');
  assert.equal(await page.evaluate("document.querySelector('.g-node[data-id=side] .turn').textContent"), 'Agent only');
  assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.g-node[data-id=side] .g-stage')].map((g) => g.getAttribute('class'))"), ['g-stage human past', 'g-stage agent now', 'g-stage agent', 'g-stage agent']);
  assert.equal(await marked('critical'), 'chain:a end');
  assert.equal(await page.evaluate("[...document.querySelectorAll('.g-edge.critical')].map((e) => e.dataset.source + '>' + e.dataset.target).join(' ')"), 'chain:a>end');
  assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.g-node[data-id=end] .g-bar rect')].map((r) => r.dataset.count + ' ' + r.dataset.status)"), ['1 done', '2 blocked']);

  // The toggles name the numbers and switch each highlight.
  assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.toggle')].map((b) => b.textContent)"), ['Needs you (0)', 'Agent can do now (2)', 'Critical path (4)']);
  assert.equal(await page.evaluate(STROKE), '2px');
  await click('#toggle-critical');
  assert.equal(await page.evaluate(STROKE), '1px');
  assert.equal(await page.evaluate("document.getElementById('toggle-critical').getAttribute('aria-pressed')"), 'false');

  // Unfold: the steps, the focus on the first; fold it again from there.
  await click('.g-node.chain > .g-main');
  await page.until(`${NODES} === 'a b c end side' && document.activeElement?.parentNode.dataset.id === 'a'`);
  assert.equal(await page.evaluate(AGENT), 'b side');
  await click('#toggle-agent');
  assert.equal(await marked('in-only'), 'b side');
  await click('#toggle-agent');
  await click('.g-node[data-id=c] > .g-main');
  assert.equal(await page.evaluate("document.getElementById('context-node').textContent"), 'Step c (c)');
  await click('.g-node[data-id=end] > .g-main');
  await click('#toggle-critical');
  assert.equal(await page.evaluate(STROKE), '3px', 'a selected node on the critical path still shows as selected');
  await click('.g-node[data-id=c] > .g-main');
  await click('.g-node[data-id=a] > .g-fold');
  await page.until(`${NODES} === 'chain:a end side'`);
  assert.equal(await page.evaluate("document.querySelector('.g-node.selected')?.dataset.id"), 'chain:a', 'the block shows that it holds the selected step');

  // A stub to a step inside a folded chain opens it.
  await page.evaluate("location.hash = 'work/end'");
  await page.until(`${NODES} === 'x y z'`);
  await click('#graph-around a');
  await page.until(`${NODES} === 'a b c end side' && document.activeElement?.parentNode.dataset.id === 'c'`);

  // The system map has no chains and no highlights.
  await page.evaluate("location.hash = 'system'");
  await page.until(`${NODES} === 'app' && document.getElementById('graph-toggles').hidden`);
  assert.deepEqual(page.problems, []);
});

test('the node panel, linked nodes across the graphs, the concern lens, and the outline by keyboard', { skip }, async (t) => {
  const m = baseModel();
  data(m, 'system/app/backend/auth/node.md').tags = ['security'];
  data(m, `questions/q-20261217-aa01-rate-limit.md`).blocking = true;
  data(m, 'decisions/d-20261217-k3f9-use-signed-cookies.md').title = 'Use <i>signed</i> cookies';
  const { info } = serve(t, toFiles(m));
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(info.url);
  const NODES = "[...document.querySelectorAll('.g-node')].map((g) => g.dataset.id).join(' ')";
  const PANEL = "document.getElementById('panel')";
  /** @param {string} title */
  const part = (title) => page.evaluate(`[...${PANEL}.querySelectorAll('section')].find((s) => s.querySelector('h4').textContent === ${JSON.stringify(title)})?.querySelector('ul').innerText`);
  /** @param {string} selector */
  const click = (selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  /** @param {string} name */
  const marked = (name) => page.evaluate(`[...document.querySelectorAll('.g-node.${name}')].map((g) => g.dataset.id).join(' ')`);

  // The panel says what the files say, as text, and what the node waits for.
  await page.until(`${NODES} === 'app'`);
  assert.equal(await page.evaluate(`${PANEL}.hidden`), true);
  await page.evaluate("location.hash = 'work/auth'");
  await page.until(`${NODES} === 'auth-login threat-model'`);
  await click('.g-node[data-id=auth-login] > .g-main');
  assert.equal(await page.evaluate(`${PANEL}.querySelector('h3').textContent`), 'Login endpoints');
  assert.equal(await page.evaluate(`${PANEL}.querySelector('.facts').textContent`), 'blocked · Implementation · on the critical path');
  assert.equal(await part('Waiting for'), 'an answer: Rate-limit login?\nDesign to be finished (through Auth)');
  assert.equal(await part('Done when'), 'endpoints pass integration tests\nnpm test -- auth');
  assert.equal(await part('Touches'), 'Authentication\nDatabase');
  assert.match(await part('Open questions'), /^Rate-limit login\? blocks this/);
  assert.match(await part('Open questions'), /Answer in the Inbox$/);
  assert.match(await part('Decisions'), /^Use <i>signed<\/i> cookies accepted/);
  assert.equal(await page.evaluate(`${PANEL}.querySelectorAll('i').length`), 0);

  // Its links are marked in the other graph, and a link leads there.
  assert.equal(await page.evaluate("document.querySelector('.tabs a[data-view=system] .badge').textContent"), '2 linked');
  await page.evaluate("location.hash = 'system/app'");
  await page.until(`${NODES} === 'backend frontend'`);
  assert.equal(await marked('linked'), 'backend', 'a closed node stands for its parts');
  await click('#panel [data-open=backend-auth]');
  await page.until(`${NODES} === 'backend-auth backend-database' && document.querySelector('.g-node.selected')?.dataset.id === 'backend-auth'`);
  assert.equal(await part('Work on this'), 'Login endpoints');
  assert.equal(await part('Connections'), 'reads and writes Database');
  assert.match(await page.evaluate("document.querySelector('#outline').textContent"), /Login endpoints/);

  // The lens: one group or concern at a time, the rest dimmed, in every view.
  assert.match(await page.evaluate("[...document.querySelectorAll('#lens option')].map((o) => o.textContent).join('|')"), /^None\|All of security \(1\)\|/);
  await page.evaluate("(() => { const s = document.getElementById('lens'); s.value = 'group:security'; s.dispatchEvent(new Event('change')); })()");
  assert.equal(await marked('in-lens'), 'backend-auth');
  await page.until("getComputedStyle(document.querySelector('.g-node[data-id=backend-database]')).opacity === '0.3'"); // once it has faded in
  assert.equal(await page.evaluate("document.querySelectorAll('#outline button.node:not(.dim)').length"), 1);
  assert.equal(await part('Concerns'), 'All of security (tagged)', 'one line for a whole group');

  // The outline: arrow keys move, close and open; what is opened keeps the focus.
  await page.evaluate("location.hash = 'outline'");
  await page.until("!document.getElementById('outline').hidden");
  const ACTIVE = "document.activeElement.closest('li')?.dataset.id";
  /** @param {string} key */
  const press = (key) => page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true }))`);
  await page.evaluate("document.querySelector('#outline button.node[data-id=backend-auth]').focus()");
  await press('ArrowLeft');
  assert.equal(await page.evaluate(ACTIVE), 'backend');
  await press('ArrowLeft');
  assert.equal(await page.evaluate("document.querySelector('#outline li[data-id=backend] > .twist').getAttribute('aria-expanded')"), 'false');
  assert.equal(await page.evaluate("document.querySelectorAll('#outline li[data-id=backend] li').length"), 0);
  await press('ArrowDown');
  assert.equal(await page.evaluate(ACTIVE), 'frontend', 'over the closed parts');
  await click('#panel [data-open=backend-database]');
  assert.equal(await page.evaluate(ACTIVE), 'backend-database', 'a link opens the parts that hold its node');

  await click('#panel header button');
  assert.equal(await page.evaluate(`${PANEL}.hidden && document.getElementById('context').hidden`), true);
  assert.deepEqual(page.problems, []);
});

test('the Inbox: a round in one batch, suggestions with their trigger, free text, and errors that keep the answers', { skip }, async (t) => {
  const m = baseModel();
  /** @param {string} id @param {Record<string, unknown>} more */
  const question = (id, more) => {
    m[`questions/${id}-x.md`] = { schema: QUESTION, data: { id, status: 'open', created: T, template: 'text-options', ...more }, body: '' };
  };
  question('q-20261217-bbbb', {
    node: 'auth', prompt: 'Which <b>provider</b>?', importance: 'decide-carefully', blocking: true, recommended: 'A', reason: 'One less thing to run.',
    options: [{ key: 'A', label: 'Hosted', detail: 'Someone else runs it.', ratings: { ux: 4, risk: 4, cost: 3 } }, { key: 'B', label: 'Own', ratings: { ux: 2 } }],
  });
  const verdicts = [{ key: 'accept', label: 'Add a limiter' }, { key: 'decline', label: 'Not now' }];
  question('q-20261217-cccc', { source: 'concern:rate-limiting', prompt: 'Limit login attempts?', recommended: 'accept', options: verdicts });
  question('q-20261217-dddd', { source: 'concern:e2e-tests', prompt: 'End-to-end tests?', options: verdicts });
  question('q-20261217-eeee', { prompt: 'Free text?', deps: ['q-20261217-bbbb'] });
  m['decisions/d-20261201-aaaa-no-limits.md'] = { schema: DECISION, data: { id: 'd-20261201-aaaa', title: 'No limits', status: 'declined', created: '2026-12-01T10:00:00Z', concerns: ['rate-limiting'], revisit: { profile: { audience: ['public'] } } }, body: 'Only friends use it.' };
  const { root, info } = serve(t, toFiles(m));
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(info.url);
  await page.until("document.querySelector('.tabs a[data-view=inbox] .badge')?.textContent === '5'");
  await page.evaluate("location.hash = 'inbox/q-20261217-bbbb'");
  await page.until("document.activeElement?.dataset.question === 'q-20261217-bbbb'");

  const CARDS = "[...document.querySelectorAll('.card')].map((c) => c.dataset.question.slice(-4)).join(' ')";
  /** @param {string} id @param {string} [rest] */
  const card = (id, rest = '') => `document.querySelector('.card[data-question="q-20261217-${id}"] ${rest}')`;
  /** @param {string} id @param {string} value */
  const choose = (id, value) => page.evaluate(`${card(id, `input[value="${value}"]`)}.click()`);
  /** @param {string} id @param {string} text */
  const write = (id, text) => page.evaluate(`(() => { const x = ${card(id, 'textarea')}; x.value = ${JSON.stringify(text)}; x.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const SEND = "document.querySelector('.inbox-bar button[type=submit]')";
  const ERROR = "document.querySelector('.inbox-bar .error').textContent";

  // Blocking first, then by importance, and last what waits for another answer. All text is text.
  assert.equal(await page.evaluate(CARDS), 'bbbb aa01 cccc dddd eeee');
  assert.equal(await page.evaluate(`${card('bbbb', 'legend')}.textContent`), 'Which <b>provider</b>?');
  assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.card[data-question$=bbbb] .chip')].map((c) => c.textContent + ' ' + c.className)`), ['UX 4/5 chip good', 'Risk 4/5 chip poor', 'Cost 3/5 chip', 'UX 2/5 chip poor']);
  assert.match(await page.evaluate(`${card('cccc')}.innerText`), /Severity here: high\. Brute force and scraping go unchecked\.\n+You declined this before \(“Only friends use it\.”\)\. It is back because the profile now has audience is public/);
  assert.equal(await page.evaluate(`${SEND}.disabled`), true);

  // Half-written answers survive a change of the files; one that can't be sent says why.
  await choose('bbbb', 'B');
  await write('bbbb', 'We know it well.');
  await post(info, { type: 'node-rename', node: 'design', payload: { title: 'Looks' } });
  await page.until("document.getElementById('outline-work').textContent.includes('Looks')");
  assert.equal(await page.evaluate(`${card('bbbb', 'textarea')}.value`), 'We know it well.');
  await choose('dddd', 'decline');
  await page.evaluate(`(() => { const s = ${card('dddd', 'select')}; s.value = 'date'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.evaluate(`${SEND}.click()`);
  assert.match(await page.evaluate(ERROR), /“End-to-end tests\?”: choose the date it comes back/);
  await page.evaluate(`(() => { const d = ${card('dddd', 'input[type=date]')}; d.value = '2027-03-01'; d.dispatchEvent(new Event('input', { bubbles: true })); })()`);

  // "Take the recommendations for the rest" leaves what was chosen; the batch goes at once.
  await page.evaluate("[...document.querySelectorAll('.inbox-bar button')].find((b) => b.textContent.startsWith('Take')).click()");
  await write('eeee', 'Yes, in my words.');
  assert.equal(await page.evaluate(`${SEND}.textContent`), 'Send 4 answers');
  await page.evaluate(`${SEND}.click()`);
  await page.until(`${CARDS} === 'aa01'`);
  assert.equal(await page.evaluate("document.querySelector('.inbox-status').textContent"), 'Sent 4 answers to the agent.');
  const events = JSON.parse(cli('pending', '--json', '--dir', root).stdout).events.filter((/** @type {any} */ e) => e.batch);
  assert.deepEqual(events.map((/** @type {any} */ e) => [e.type, e.payload]), [
    ['answer', { question: 'q-20261217-bbbb', option: 'B', note: 'We know it well.' }],
    ['accept-suggestion', { question: 'q-20261217-cccc' }],
    ['decline-suggestion', { question: 'q-20261217-dddd', revisit: { date: '2027-03-01' } }],
    ['answer', { question: 'q-20261217-eeee', note: 'Yes, in my words.' }],
  ]);
  assert.equal(new Set(events.map((/** @type {any} */ e) => e.batch)).size, 1);
  assert.equal(cli('validate', '--dir', root).status, 0);
  assert.deepEqual(page.problems, []);
});

test('the Inbox: verdicts alone don\'t wake the agent, and the page offers to tell it; words on a suggestion go to the chat', { skip }, async (t) => {
  const m = baseModel();
  m['questions/q-20261217-cccc-x.md'] = { schema: QUESTION, data: { id: 'q-20261217-cccc', status: 'open', created: T, template: 'text-options', source: 'concern:rate-limiting', prompt: 'Limit login attempts?' }, body: '' };
  const { root, info } = serve(t, toFiles(m));
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(info.url);
  const CARD = 'document.querySelector(\'.card[data-question="q-20261217-cccc"]\')';
  const SEND = "document.querySelector('.inbox-bar button[type=submit]').click()";
  const STATUS_LINE = "document.querySelector('.inbox-status').textContent";
  const pending = () => JSON.parse(cli('pending', '--json', '--dir', root).stdout).events.map((/** @type {any} */ e) => [e.type, e.wake, e.payload.text ?? '']);
  await page.until(`${CARD} !== null`);
  await page.evaluate("location.hash = 'inbox'");

  await page.evaluate(`(() => { const r = [...${CARD}.querySelectorAll('input[type=radio]')].at(-1); r.click(); const x = ${CARD}.querySelector('textarea'); x.value = 'Only for sign-up?'; x.dispatchEvent(new Event('input', { bubbles: true })); ${SEND}; })()`);
  await page.until(`${STATUS_LINE}.startsWith('Sent 1 answer to the agent.')`);
  assert.deepEqual(pending(), [['chat', true, 'About the suggestion “Limit login attempts?” (q-20261217-cccc): Only for sign-up?']]);
  assert.equal(await page.evaluate(`${CARD}.querySelector('input:checked')`), null, 'still open, with an empty card');

  // A refused send says why, and keeps the answer to send again.
  await page.evaluate("window.realFetch = window.fetch; window.fetch = async () => new Response(JSON.stringify({ ok: false, error: 'The files are busy.' }), { status: 503 })");
  await page.evaluate(`(() => { ${CARD}.querySelector('input[value=accept]').click(); ${SEND}; })()`);
  await page.until("document.querySelector('.inbox-bar .error').textContent === 'The files are busy.'");
  assert.equal(await page.evaluate(`${CARD}.querySelector('input:checked').value`), 'accept');
  assert.equal(pending().length, 1);
  await page.evaluate(`(() => { window.fetch = window.realFetch; ${SEND}; })()`);
  await page.until(`${STATUS_LINE}.includes('the next time you write to it')`);
  await page.evaluate("document.querySelector('.inbox-status button').click()");
  await page.until(`${STATUS_LINE} === 'Told the agent.'`);
  assert.deepEqual(pending().slice(1).map((/** @type {any[]} */ e) => e.slice(0, 2)), [['accept-suggestion', false], ['chat', true]]);
  assert.deepEqual(page.problems, []);
});

test('the decisions log, the chat on its own, and the banner for what is out of date', { skip }, async (t) => {
  const m = baseModel();
  Object.assign(data(m, DECF), { revisit: { date: '2026-12-18' }, nodes: ['backend-auth'] });
  /** @param {string} id @param {Record<string, unknown>} more @param {string} body */
  const decision = (id, more, body) => {
    m[`decisions/${id}-x.md`] = { schema: DECISION, data: { id, ...more }, body };
  };
  decision('d-20261218-aaaa', { title: 'No <i>animations</i>', status: 'declined', created: '2026-12-18T10:00:00Z' }, 'They distract.');
  decision('d-20261201-bbbb', { title: 'Use tokens', status: 'superseded', created: '2026-12-01T10:00:00Z', superseded_by: DEC }, '');
  const { root, info } = serve(t, toFiles(m));
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(info.url);
  await page.evaluate("location.hash = 'decisions'");
  const LOG = "[...document.querySelectorAll('.log details')].map((x) => x.dataset.decision).join(' ')";
  await page.until(`${LOG} === 'd-20261218-aaaa ${DEC}'`);
  /** @param {string} selector @param {string} value @param {string} event */
  const set = (selector, value, event) => page.evaluate(`(() => { const x = document.querySelector('${selector}'); x.value = '${value}'; x.dispatchEvent(new Event('${event}')); })()`);

  // Filter and search; an address opens a decision that the filter hides.
  await set('.log-top select', 'due', 'change');
  assert.equal(await page.evaluate(LOG), DEC);
  await set('.log-top select', 'current', 'change');
  await set('.log-top input', 'DISTRACT animations', 'input');
  assert.equal(await page.evaluate(LOG), 'd-20261218-aaaa');
  assert.equal(await page.evaluate("document.querySelector('.log strong').textContent"), 'No <i>animations</i>');
  await page.evaluate("location.hash = 'decisions/d-20261201-bbbb'");
  await page.until("document.querySelector('.log details[open]')?.dataset.decision === 'd-20261201-bbbb'");
  await page.evaluate("[...document.querySelectorAll('.log details[open] button')].at(-1).click()");
  await page.until(`document.querySelector('.log details[data-decision="${DEC}"]').open`);
  assert.match(await page.evaluate(`document.querySelector('.log details[data-decision="${DEC}"]').innerText`), /look at it again[\s\S]*Back because: 2026-12-18 has come/);

  // Changing one starts a message, and keeps what was being written.
  await page.evaluate("document.getElementById('input').value = 'One thing.'");
  await page.evaluate(`document.querySelector('[data-discuss="${DEC}"]').click()`);
  assert.match(await page.evaluate("document.getElementById('input').value"), new RegExp(`^One thing\\.\\n\\nAbout the decision “.+” \\(${DEC}\\): $`));

  // The banner names it in plain words and leads there; the agent can be asked to go through them.
  await page.until(shown('banner-stale'));
  assert.match(await page.evaluate("document.getElementById('banner-stale').textContent"), /may be out of date.*A decision to look at again: /);
  await page.evaluate("[...document.querySelectorAll('.stale button')].find((b) => b.textContent.startsWith('Ask')).click()");
  await page.until(`!${shown('banner-stale')}`);
  assert.match(cli('pending', '--dir', root).stdout, /#1 chat: "Please go through what `lint` lists/);

  // Alone, the chat has the page; no agent listens, so the message waits. Hidden stays hidden.
  await page.evaluate("location.hash = 'chat'");
  await page.until("document.getElementById('main').classList.contains('chat-only')");
  assert.ok(await page.evaluate("document.querySelector('.side').getBoundingClientRect().width === document.getElementById('main').getBoundingClientRect().width"));
  await page.until("document.querySelector('.msg-user .waits')?.textContent === 'waiting for the agent'");
  await page.open(info.url);
  await page.until("performance.getEntriesByType('resource').some((r) => r.name.endsWith('/api/lint') && r.responseEnd > 0)");
  assert.equal(await page.evaluate(shown('banner-stale')), false);
  assert.deepEqual(page.problems, []);
});

test('from an empty repo to a profile and first graphs, all on the page (Phase 1 acceptance)', { skip }, async (t) => {
  const { root, info } = serve(t, { 'README.md': '# x\n' });
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(info.url);
  const START = "document.querySelector('.start button[type=submit]')";

  // A new project opens on the form; it needs a few words, and nothing else.
  await page.until("!document.querySelector('.start').hidden && document.querySelector('.tabs a[aria-current]').dataset.view === 'project'");
  await page.evaluate(`${START}.click()`);
  assert.equal(await page.evaluate("document.querySelector('.start .error').textContent"), 'Say in a few words what you want to build.');
  await page.evaluate("document.getElementById('start-what').value = 'A tip calculator for my blog.'");
  await page.evaluate("document.querySelector('.start input[value=throwaway]').click(); document.querySelector('.start input[value=days]').click()");
  await page.evaluate(`${START}.click()`);
  await page.until("document.querySelector('#about [role=status]').checkVisibility()");
  const [event] = JSON.parse(cli('pending', '--json', '--dir', root).stdout).events;
  assert.equal(event.payload.text, 'What I want to build: A tip calculator for my blog.\n\n- ambition: throwaway\n- lifespan: days\n\nNot sure about: audience, data_sensitivity. Please recommend.');

  // It still knows after a reload.
  await page.open(info.url);
  await page.until("document.querySelector('#about [role=status]').checkVisibility()");
  assert.equal(await page.evaluate("document.querySelector('.start').checkVisibility()"), false);

  // The agent's part, by its CLI: the profile, then the graphs. The page follows, on the same view.
  /** @param {string} yaml */
  const patch = (yaml) => {
    const r = spawnSync(process.execPath, [CLI, 'patch', '--dir', root], { input: yaml, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  };
  patch('ops:\n  - op: create\n    kind: profile\n    set:\n      ambition: throwaway\n      lifespan: days\n      audience: public\n      data_sensitivity: none\n      platforms: [web]\n    body: A tip calculator <b>for fun</b>.\n');
  await page.until("document.querySelector('.project dl')?.checkVisibility()");
  assert.equal(await page.evaluate("[...document.querySelectorAll('.project dl > *')].map((x) => x.querySelector('select')?.selectedOptions[0].text ?? x.textContent).join('|')"), 'Ambition|A throwaway|Lifespan|Days|Audience|Anyone|Data|Nothing sensitive|Platforms|web');
  assert.match(await page.evaluate("document.querySelector('.project .md').textContent"), /<b>for fun<\/b>/);
  await page.evaluate("location.hash = 'system'");
  await page.until("document.getElementById('graph-message').textContent.startsWith('Nothing here yet')");
  patch('ops:\n  - {op: create, kind: node, graph: system, id: widget, set: {title: Widget, status: sketched, summary: The calculator.}}\n'
    + '  - {op: create, kind: node, graph: work, id: setup, set: {title: Setup, status: fog}}\n  - {op: create, kind: node, graph: work, id: publish, set: {title: Publish, status: fog}}\n');
  await page.until("document.querySelector('.g-node[data-id=widget]') !== null");
  await page.evaluate("location.hash = 'project'");
  await page.until("document.querySelector('.project-about').innerText.includes('System map: 1 part')");
  assert.match(await page.evaluate("document.querySelector('.project-about').innerText"), /Work graph: 2 pieces of work, 0 done; 0 need you, the agent can do 0 now/);
  assert.equal(cli('validate', '--dir', root).status, 0);
  assert.deepEqual(page.problems, []);
});

test('the page shows the error when a send is refused, and keeps the text', { skip }, async (t) => {
  const { info } = serve(t);
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(info.url);
  await page.until("document.querySelectorAll('button.node').length > 0");
  await page.evaluate(`(() => {
    document.getElementById('input').value = 'x'.repeat(1100000);
    document.getElementById('composer').requestSubmit();
  })()`);
  await page.until("document.getElementById('send-error').textContent.includes('Too large')");
  assert.equal(await page.evaluate("document.getElementById('input').value.length"), 1100000);
});

test('the page shows a command waiting for approval exactly, and approving it lets the detector run it', { skip }, async (t) => {
  const cmd = 'node -e "require(\'fs\').writeFileSync(\'ran.txt\', \'<b>x</b>\')"';
  const m = baseModel();
  m[SMOKE] = commandConcern(cmd);
  const { root, info } = serve(t, toFiles(m));
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(info.url);
  await page.until(shown('approvals'));
  assert.equal(await page.evaluate("document.querySelector('#approvals-list code').textContent"), cmd, 'shown exactly, as text');
  assert.equal(await page.evaluate("document.querySelectorAll('#approvals-list b').length"), 0);
  assert.equal(await page.evaluate("document.querySelector('#approvals-list .from').textContent"), 'from .vision-ide/concerns/smoke.yaml (concern smoke); stopped after 60 s');
  assert.equal(existsSync(join(root, 'ran.txt')), false);

  await page.evaluate("document.querySelector('#approvals-list button').click()");
  await page.until("document.getElementById('approvals').hidden");
  const r = cli('detect', 'smoke', '--dir', root);
  assert.match(r.stdout, /: present \(0\.95\): exit 0/);
  assert.equal(existsSync(join(root, 'ran.txt')), true);
  assert.deepEqual(page.problems, []);
});

test('an existing project: the scan instead of the form, issues, unconfirmed parts, the theme (VISION §19)', { skip }, async (t) => {
  const { info, root } = serve(t, { 'README.md': '# x\n' });
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/app.js'), 'export const a = 1; // FIXME: <b>wrong</b> name\n');
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  /** @param {string[]} args @param {string} [input] */
  const vi = (args, input) => {
    const r = spawnSync(process.execPath, [CLI, ...args, '--dir', root], { input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  };
  await page.open(info.url);
  await page.until("document.querySelector('.scan')?.innerText.startsWith('This project exists already')");
  assert.equal(await page.evaluate("document.querySelector('.start').checkVisibility()"), false);
  vi(['progress', 'map', 'reading', 'src', '--at', '1', '--of', '2']);
  await page.until("document.querySelector('.phases .now')?.textContent === 'Drawing the system mapreading src (1 of 2)'");
  assert.match(await page.evaluate("document.getElementById('banner-progress').textContent"), /Drawing the system map: reading src/);

  vi(['patch'], 'ops:\n  - op: create\n    kind: node\n    graph: system\n    id: app\n    set:\n      title: App\n      status: sketched\n      summary: All of it.\n      inferred: true\n  - op: create\n    kind: node\n    parent: app\n    id: core\n    set:\n      title: Core\n      status: sketched\n      summary: The core.\n      inferred: true\n  - op: create\n    kind: profile\n    set:\n      ambition: product\n      inferred: [ambition]\n    body: A tool.\n  - op: create\n    kind: chapter\n    set:\n      id: users\n      title: Users\n      status: open\n');
  vi(['progress', '--end']);
  await page.until("document.querySelector('.chapters')?.textContent === 'Usersnot asked yet'");
  assert.equal(await page.evaluate("document.querySelector('.scan').hidden"), true);
  await page.evaluate("document.getElementById('profile-confirm').click()");
  await page.until("!document.getElementById('profile-confirm')");

  await page.evaluate("location.hash = 'system'");
  await page.until("document.querySelector('.g-node[data-id=app].unconfirmed')");
  await page.evaluate("document.querySelector('.g-node[data-id=app] > .g-main').dispatchEvent(new MouseEvent('click', { bubbles: true }))");
  await page.evaluate("[...document.querySelectorAll('#panel button')].find((b) => b.textContent.startsWith('Confirm it and all')).click()");
  await page.until("document.querySelector('.g-node[data-id=app]:not(.unconfirmed)')");
  assert.doesNotMatch(readFileSync(join(root, '.vision-ide/system/app/core/node.md'), 'utf8'), /inferred/);

  // The button finds what is new, wakes the agent, and a dismissed one doesn't return.
  await page.evaluate("location.hash = 'inbox'");
  const press = (/** @type {string} */ text) => page.evaluate(`[...document.querySelectorAll('.inbox button')].find((b) => b.textContent === ${JSON.stringify(text)}).click()`);
  await press('Check for new issues');
  await page.until("document.querySelector('[data-issue] span')?.textContent === 'FIXME: <b>wrong</b> name'");
  assert.match(cli('pending', '--dir', root).stdout, /issues-found/);
  await press('Dismiss');
  await page.until("!document.querySelector('[data-issue]')");
  await press('Check for new issues');
  await page.until("document.querySelector('.inbox').innerText.includes('Nothing new.')");

  const BG = "getComputedStyle(document.body).backgroundColor";
  await page.evaluate("(() => { const s = document.getElementById('theme'); s.value = 'dark'; s.dispatchEvent(new Event('change')); })()");
  assert.equal(await page.evaluate(BG), 'rgb(22, 22, 21)');
  await page.open(info.url);
  await page.until(`document.getElementById('theme')?.value === 'dark' && ${BG} === 'rgb(22, 22, 21)'`);
  assert.deepEqual(page.problems, []);
});

test('workflows: change a type by hand, review a branch, and the switch for being away (VISION §19)', { skip }, async (t) => {
  /** @param {string} id @param {Record<string, unknown>} more */
  const work = (id, more) => nodeMd({ id, title: id, graph: 'work', status: 'ready', summary: 'A step.', type: 'task', touches: ['app'], done_when: ['it works'], ...more });
  const { info, root } = serve(t, {
    'project.md': '---\nambition: product\n---\nA tool.\n',
    'system/app/node.md': nodeMd({ id: 'app', title: 'App', graph: 'system', status: 'sketched', summary: 'The app.' }),
    'work/pay/node.md': nodeMd({ id: 'pay', title: 'Pay', graph: 'work', status: 'sketched', summary: 'Paying.', branch: 'feat/pay' }),
    'work/pay/a/node.md': work('build-pay', { stage: 'plan', loops: [{ from: 'test', to: 'plan', why: 'The amount was wrong', at: '2026-12-17T10:00:00Z' }] }),
    'work/pay/b/node.md': nodeMd({ id: 'look', title: 'Look at it', graph: 'work', status: 'ready', summary: 'Check.', type: 'human-review', stage: 'review' }),
    'reviews/look.md': '## Try it\n\n1. Run `npm start`\n',
  });
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  const press = (/** @type {string} */ box, /** @type {string} */ text) => page.evaluate(`[...document.querySelectorAll('${box} button')].find((b) => b.textContent === ${JSON.stringify(text)}).click()`);
  const select = (/** @type {string} */ id) => page.evaluate(`document.querySelector('.g-node[data-id=${id}] > .g-main').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
  await page.open(info.url);
  await page.until("document.querySelector('.type')");
  await page.evaluate("location.hash = 'work/pay'");
  await page.until("document.querySelector('.g-node[data-id=look]')");
  await select('build-pay');
  const text = await page.evaluate("document.getElementById('panel').innerText");
  assert.match(text, /Agent only: Plan/);
  assert.match(text, /Test → Plan: The amount was wrong/);
  await press('#panel', 'Grill me on this');
  await page.until("document.getElementById('panel').innerText.includes('Asked: the questions come')");

  // Take the Plan step out: the node that stood there goes on at Build.
  await page.evaluate("location.hash = 'workflows'");
  await press('.type[data-type=task]', 'Edit');
  await page.evaluate("document.querySelector('.stage-edit[data-stage=plan] [aria-label^=Remove]').click()");
  await press('.workflows', 'Look at the change');
  assert.equal(await page.evaluate("[...document.querySelectorAll('.compare .flow')].map((f) => [...f.children].map((c) => c.textContent).join(' ')).join(' | ')"), 'Grill Plan Build Test | Grill Build Test');
  await press('.workflows', 'Save');
  await page.until("document.querySelector('.type[data-type=task]')?.textContent.includes('changed in this project')");
  assert.match(readFileSync(join(root, '.vision-ide/work/pay/a/node.md'), 'utf8'), /stage: build/);

  await page.evaluate("location.hash = 'inbox'");
  await press('.inbox', 'Open the manual');
  await page.until("document.querySelector('#panel .review code')?.textContent === 'npm start'");
  await press('#panel', 'Something is wrong');
  assert.equal(await page.evaluate("document.activeElement.tagName"), 'TEXTAREA', 'it needs a reason first');
  await press('#panel', 'Approve');
  await page.until("document.getElementById('panel').querySelector('.facts').textContent.startsWith('done')");
  assert.match(cli('pending', '--dir', root).stdout, /review-approve/);

  await page.evaluate("location.hash = 'away'");
  await page.evaluate("document.getElementById('away-switch').click()");
  await page.until("document.getElementById('away-switch').textContent.startsWith(\"I'm back\")");
  assert.match(await page.evaluate("document.getElementById('banner-away').textContent"), /works on its own/);
  assert.match(cli('away', 'next', '--dir', root).stdout, /^work on build-pay/);
  assert.equal(cli('away', 'finish', '--why', 'every path needs you', '--dir', root).status, 0);
  await page.until("document.getElementById('away').innerText.includes('because every path needs you')");
  assert.deepEqual(page.problems, []);
});
