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
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { findChrome, launchChrome } from './browser.js';
import { nodeMd } from './helpers.js';
import { baseModel, commandConcern, data, SMOKE, toFiles } from './model.js';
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
  await page.until(`${STATUS} === 'waiting'`);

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

test('the work graph: chains fold and unfold, and what can start and the critical path stand out', { skip }, async (t) => {
  /** @param {string} id @param {string} status @param {string[]} [deps] */
  const work = (id, status, deps = []) => nodeMd({ id, title: `Step ${id}`, graph: 'work', status, summary: 'A step.', type: 'task', mode: 'afk', touches: ['app'], done_when: ['it works'], edges: deps.map((to) => ({ to, kind: 'depends-on' })) });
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
  assert.equal(await marked('can-start'), 'chain:a side');
  assert.equal(await marked('critical'), 'chain:a end');
  assert.equal(await page.evaluate("[...document.querySelectorAll('.g-edge.critical')].map((e) => e.dataset.source + '>' + e.dataset.target).join(' ')"), 'chain:a>end');
  assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.g-node[data-id=end] .g-bar rect')].map((r) => r.dataset.count + ' ' + r.dataset.status)"), ['1 done', '2 blocked']);

  // The toggles name the numbers and switch each highlight.
  assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.toggle')].map((b) => b.textContent)"), ['Can start now (2)', 'Critical path (4)']);
  assert.equal(await page.evaluate(STROKE), '2px');
  await click('#toggle-critical');
  assert.equal(await page.evaluate(STROKE), '1px');
  assert.equal(await page.evaluate("document.getElementById('toggle-critical').getAttribute('aria-pressed')"), 'false');

  // Unfold: the steps, the focus on the first; fold it again from there.
  await click('.g-node.chain > .g-main');
  await page.until(`${NODES} === 'a b c end side' && document.activeElement?.parentNode.dataset.id === 'a'`);
  assert.equal(await marked('can-start'), 'b side');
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
  assert.equal(await page.evaluate(`${PANEL}.querySelector('.facts').textContent`), 'blocked · task · afk · on the critical path');
  assert.equal(await part('Waiting for'), 'an answer: Rate-limit login?\nDesign to be finished (through Auth)');
  assert.equal(await part('Done when'), 'endpoints pass integration tests\nnpm test -- auth');
  assert.equal(await part('Touches'), 'Authentication\nDatabase');
  assert.match(await part('Open questions'), /^Rate-limit login\? blocks this/);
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

test('an empty project: the graphs say so', { skip }, async (t) => {
  const { info } = serve(t, { 'README.md': '# x\n' });
  const page = await launchChrome(t, /** @type {string} */ (chrome));
  await page.open(info.url);
  await page.until("document.getElementById('graph-message').textContent.startsWith('Nothing here yet')");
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
