// @ts-check
/**
 * `vision-ide away [next | wait | skip | finish]` (design §16.7): the work while the user is away.
 *   away                       is it on, with which settings
 *   away next                  what to do now: work, wait, pause or finish
 *   away wait                  run in the background during a pause; ends when it is time to wake
 *   away start --said "…"      switch it on because the user asked for it in the chat
 *   away skip <node> --why …   leave a node for the user this time
 *   away finish [--why …]      end it; the page shows the summary
 */
import { parseArgs } from 'node:util';
import { logAway, nextAway, readAway, readUsage, startAway, WARM_MS, writeAway } from '../lib/away.js';
import { buildIndex } from '../lib/index.js';
import { loadModel } from '../lib/model.js';
import { touchServer } from '../lib/notify-server.js';
import { findProject } from '../lib/project.js';

/** @param {number} ms */
const clock = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param {string[]} argv @returns {Promise<number>} */
export async function run(argv) {
  const { values, positionals: [action, id] } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { why: { type: 'string' }, said: { type: 'string' }, dir: { type: 'string' } } });
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide away: ${message}\n`);
    return 1;
  };
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const { visionDir } = project;
  const away = readAway(visionDir);
  /** @param {string} text */
  const say = (text) => {
    process.stdout.write(`${text}\n`);
    return 0;
  };
  /** @param {string} reason */
  const finish = async (reason) => {
    writeAway(visionDir, { ...away, on: false, ended: new Date().toISOString(), reason, paused_until: null });
    await touchServer(visionDir);
  };
  switch (action) {
    case undefined: {
      const s = away.settings;
      const u = readUsage(visionDir);
      return say(`${away.on ? `on since ${away.started}` : 'off'}: ${s.mode}, ${s.parallel === 1 ? 'one node at a time' : `up to ${s.parallel} at a time`}, pause at ${s.pause_at}%${s.max_nodes ? `, at most ${s.max_nodes} nodes` : ''}${s.until ? `, until ${s.until}` : ''}\nusage: ${u.fresh && u.five_hour ? `${Math.round(u.five_hour.used)}% of the 5 hours, back at ${clock(u.five_hour.resets)}` : 'not known (vision-ide init --usage lets the page show it)'}`);
    }
    case 'next': {
      const next = nextAway(loadModel(buildIndex(visionDir)), away, readUsage(visionDir));
      const paused = next.do === 'pause' ? new Date(next.until).toISOString() : null;
      if (away.on && paused !== away.paused_until) {
        writeAway(visionDir, { ...away, paused_until: paused });
        await touchServer(visionDir);
      }
      switch (next.do) {
        case 'off': return say('off: the user is here (or switched it off). Stop, and go back to listening.');
        case 'finish':
          await finish(next.reason);
          return say(`finished: ${next.reason}.\nTell the user with vi say what was done and what needs them, and send one push notification if you have that tool.`);
        case 'pause': return say(`pause until ${clock(next.until)}: the 5-hour limit is close. Start no new work. Run vision-ide away wait in the background, and end your turn.`);
        case 'wait': return say(`nothing new to start; still running: ${next.busy.join(', ')}. End your turn; the workers wake you.`);
        default: return say([
          ...next.nodes.map((n) => `work on ${n.id}${n.over.length ? ` (goes past the open review ${n.over.join(', ')}: only if redoing it later would be cheap; otherwise vision-ide away skip ${n.id} --why "…")` : ''}`),
          ...(next.busy.length ? [`still running: ${next.busy.join(', ')}`] : []),
          'for each: vision-ide stage <node>, start it, hand it to a fresh subagent, then done or fail; then vision-ide away next',
        ].join('\n'));
      }
    }
    case 'wait': {
      const next = nextAway(loadModel(buildIndex(visionDir)), away, readUsage(visionDir));
      if (next.do !== 'pause') return say('no pause: run vision-ide away next');
      const reset = next.until + 60_000;
      const wake = next.warm ? Math.min(Date.now() + WARM_MS, reset) : reset;
      // In short steps: the user may switch it off, and a sleeping computer stops the clock.
      while (Date.now() < wake) {
        await sleep(Math.min(15_000, wake - Date.now()));
        if (!readAway(visionDir).on) return say('switched off while paused: stop');
      }
      return say(Date.now() >= reset ? 'the limit has reset: run vision-ide away next' : `still paused until ${clock(next.until)}; this wake-up kept the cache warm. Do nothing else: run vision-ide away wait in the background again and end your turn`);
    }
    case 'skip': {
      if (!id || !values.why?.trim()) return fail('name the node, and say why with --why "…"');
      writeAway(visionDir, { ...away, skipped: { ...away.skipped, [id]: values.why.trim() } });
      logAway(visionDir, { node: id, title: String(buildIndex(visionDir).nodes.get(id)?.data.title ?? id), what: 'skipped', note: values.why.trim() });
      await touchServer(visionDir);
      return say(`${id} is left for the user`);
    }
    case 'start':
      if (!values.said?.trim()) return fail('only the user switches it on: on the page, or give their words with --said "…"');
      writeAway(visionDir, startAway(away, {}));
      await touchServer(visionDir);
      return say('on: run vision-ide away next');
    case 'finish':
      await finish(values.why?.trim() || 'the agent ended it');
      return say('ended; the page shows the summary');
    default: return fail(`unknown action "${action}"; use start, next, wait, skip or finish`);
  }
}
