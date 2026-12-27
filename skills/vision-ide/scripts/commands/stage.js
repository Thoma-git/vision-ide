// @ts-check
/**
 * `vision-ide stage <node> [start | done | fail]` (design §16.4): where a node stands in its
 * workflow, what to do there, and moving it on.
 *   stage <node>                              print it, with the current stage's instructions
 *   stage <node> start                        the agent begins this stage (shown on the page)
 *   stage <node> done [--said "…"]            on to the next; a human stage needs the user's words
 *   stage <node> fail --why "…" [--to stage]  back; also reopens a finished node
 *   stage <node> release                      it isn't being worked on after all
 */
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { groupOf, turnOf } from '../../assets/shared/flow.js';
import { isLeaf } from '../../assets/shared/graph.js';
import { logAway, passReviews, readAway } from '../lib/away.js';
import { worktreeOf } from '../lib/branches.js';
import { guardState } from '../lib/claude-settings.js';
import { buildIndex } from '../lib/index.js';
import { EXEC_FILE, loadModel, readExec, writeRuntime } from '../lib/model.js';
import { touchServer } from '../lib/notify-server.js';
import { applyPatch, formatPatchResult } from '../lib/patch.js';
import { findProject } from '../lib/project.js';
import { doneOp, failOp } from '../lib/stages.js';

/** Types whose agent stages change files: they need a branch and the guard. */
const BRANCH_TYPES = new Set(['task', 'fix', 'prototype', 'docs']);

/** @param {string[]} argv @returns {Promise<number>} */
export async function run(argv) {
  const { values, positionals: [id, action] } = parseArgs({
    args: argv, allowPositionals: true, strict: true,
    options: { why: { type: 'string' }, to: { type: 'string' }, said: { type: 'string' }, dir: { type: 'string' } },
  });
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide stage: ${message}\n`);
    return 1;
  };
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const { root, visionDir } = project;
  if (!id) return fail('name a work node');
  const index = buildIndex(visionDir);
  const model = loadModel(index);
  const node = index.nodes.get(id);
  if (!node || node.graph !== 'work') return fail(`there is no work node "${id}"`);
  if (!isLeaf(model, id)) return fail(`"${id}" has parts; its workflow is theirs: ${node.children.join(', ')}`);
  const turn = turnOf(model, id);
  const { stages, at } = turn;
  if (!stages.length) return fail(`"${id}" has no workflow yet: give it a type first`);
  const stage = stages[at];
  const group = groupOf(model, id);
  const title = String(node.data.title ?? id);

  /** @param {(exec: import('../lib/model.js').Exec) => void} change */
  const exec = (change) => {
    const now = readExec(visionDir);
    change(now);
    writeRuntime(visionDir, EXEC_FILE, now);
  };
  /** @param {Record<string, unknown>} op @returns {Promise<string | null>} the errors, or null */
  const patch = async (op) => {
    const result = await applyPatch(visionDir, { ops: [op] });
    return result.ok ? null : formatPatchResult(result);
  };

  if (action === undefined) {
    const strip = stages.map((s, i) => `${i < at ? '✓ ' : ''}${i === at ? '[' : ''}${s.title} ${s.who === 'human' ? '👤' : '🤖'}${i === at ? ']' : ''}`).join(' → ');
    const loops = Array.isArray(node.data.loops) ? node.data.loops : [];
    const lines = [`${title} (${id}): ${turn.label}`, strip];
    if (group) lines.push(`branch: ${String(index.nodes.get(group)?.data.branch)} (group ${group}); ${existsSync(worktreeOf(index, group)) ? `work in ${worktreeOf(index, group)}` : `not created yet: vision-ide branch ${group}`}`);
    if (Array.isArray(node.data.docs)) lines.push(`read first, in full: ${node.data.docs.join(', ')}`);
    for (const l of loops) lines.push(`went back ${l.from} → ${l.to}: ${l.why}`);
    if (stage) lines.push('', `${stage.title}${stage.skill ? ` (use the ${stage.skill} skill if it is installed)` : ''}: ${stage.do}`, stage.who === 'human' ? `then: vision-ide stage ${id} done --said "<the user's words>"` : turn.who === 'running' ? `then: vision-ide stage ${id} done, or fail --why "…"` : `first: vision-ide stage ${id} start; then done, or fail --why "…"`);
    process.stdout.write(`${lines.join('\n')}\n`);
    return 0;
  }
  if (action === 'release') {
    exec((e) => delete e[id]);
    await touchServer(visionDir);
    process.stdout.write(`${id} is free again\n`);
    return 0;
  }
  if (action === 'start') {
    if (turn.who === 'running') return fail(`the agent is on "${id}" already (vision-ide stage ${id} release, if that isn't so any more)`);
    const away = readAway(visionDir);
    const passing = away.on && away.settings.mode === 'keep-going' ? turnOf(passReviews(model).model, id) : turn;
    if (passing.who !== 'agent') return fail(`"${id}" isn't the agent's to go on with: ${turn.label.toLowerCase()}${turn.why ? ` (chapter ${turn.why})` : ''}`);
    if (away.on && node.data.stop) return fail(`"${id}" is a stop point while the user is away`);
    if (BRANCH_TYPES.has(String(node.data.type)) && !stage.early) {
      if (!group) return fail(`"${id}" changes files, so it needs a branch: put it with related nodes under a parent that has one (branch: feat/…) and a human-review node`);
      if (guardState(root) !== 'ok') return fail('protect the main branch first: vision-ide guard install (ask the user)');
    }
    exec((e) => { e[id] = { stage: stage.id, at: new Date().toISOString() }; });
    await touchServer(visionDir);
    process.stdout.write(`${title}: ${stage.title} started\n${stage.do}\n`);
    return 0;
  }
  if (action === 'done') {
    if (!stage) return fail(`"${id}" is finished already`);
    if (stage.who === 'human' && !values.said?.trim()) return fail(`${stage.title} is the user's: give their words with --said "…", never your own`);
    if (stage.who === 'agent' && turn.who !== 'running') return fail(`start it first: vision-ide stage ${id} start`);
    const { op, next } = doneOp(id, turn);
    const error = await patch(op);
    if (error) return fail(`it can't move on yet:\n${error}`);
    exec((e) => delete e[id]);
    logAway(visionDir, { node: id, title, what: next ? 'stage' : 'finished', ...(next ? { note: `${stage.title} → ${next.title}` } : {}) });
    await touchServer(visionDir);
    process.stdout.write(next ? `${title}: ${stage.title} done; next ${next.title} (${next.who === 'human' ? 'the user' : 'the agent'})\n${next.do}\n` : `${title} is finished\nhint  check the concerns: vision-ide concerns --moment postflight --node ${id}\n`);
    return 0;
  }
  if (action === 'fail') {
    if (!values.why?.trim()) return fail('say why with --why "…"');
    if (values.to !== undefined && !stages.slice(0, at + 1).some((s) => s.id === values.to)) return fail(`--to is this stage or an earlier one: ${stages.slice(0, at + 1).map((s) => s.id).join(', ')}`);
    const { op, to, limit } = failOp(id, node.data, turn, values.why, values.to, new Date());
    const error = await patch(op);
    if (error) return fail(error);
    exec((e) => delete e[id]);
    logAway(visionDir, { node: id, title, what: 'failed', note: values.why.trim() });
    await touchServer(visionDir);
    process.stdout.write(`${title}: back to ${stages.find((s) => s.id === to)?.title}${limit ? '. It failed 3 times without the user, so it is theirs now: tell them what you tried and what you need' : ''}\n`);
    return 0;
  }
  return fail(`unknown action "${action}"; use start, done, fail or release`);
}
