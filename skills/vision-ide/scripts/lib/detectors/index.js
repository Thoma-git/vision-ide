// @ts-check
/**
 * Detectors (design §8.2; VISION §4.4): is a concern's practice in place?
 *
 * Each returns `{state, evidence, confidence}`. The state is about the practice the
 * concern wants: `present` (in place), `absent` (looked, and it isn't), or `unknown`
 * (not detected: a scan cap, an unreadable file, a command that needs approval or timed
 * out, a rubric only the agent can judge). `unknown` is never reported as `absent`.
 *
 * A concern is *handled* when a decision covers it (the `decision_exists` check, which
 * every concern gets, listed or not), or when any other detector except
 * `reviewer_rubric` is `present` with confidence ≥ 0.6 and none found a counter-example
 * (a `code_pattern` with `expect: absent` that matched, or a graph rule naming nodes).
 *
 * Confidence by type: present / absent
 * - file_exists 0.9 / 0.9
 * - config_contains 0.9 / 0.8 (0.7 when the file doesn't exist)
 * - ci_step 0.9 / 0.8 (0.7 when there is no CI configuration)
 * - code_pattern 0.7 / 0.6 for `expect: present`. With `expect: absent`, finding the
 *   pattern means the practice is missing (absent, 0.8: a counter-example), and finding
 *   none is present at 0.5: it shows no case, not the practice, so it never handles a
 *   concern alone. With no file matching the glob, 0.5 either way.
 * - command_passes 0.95 / 0.9; graph_check and decision_exists 1.
 *
 * Commands run only in `run` mode (`vi detect`), which keeps each result; in `cached`
 * mode (`vi concerns`, which checks many concerns at once) a command's last kept result is
 * used, and a command that never ran is `unknown`.
 */
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { commandHash, DEFAULT_TIMEOUT, readApprovals, readCommandResults, saveCommandResult } from '../approvals.js';
import { buildIndex } from '../index.js';
import { concernDecisions, revisitContext } from '../revisit.js';
import { GRAPH_RULES } from './graph-rules.js';
import { capNote, findFiles, hitLine, listFiles, listOf, Reader, SCAN_LIMITS } from './scan.js';

/** @typedef {import('../index.js').ProjectIndex} ProjectIndex */
/** @typedef {import('../concerns.js').Concern} Concern */
/** @typedef {import('./scan.js').ScanLimits} ScanLimits */
/** @typedef {import('./scan.js').Listing} Listing */
/** @typedef {Record<string, unknown>} Data */
/** @typedef {'present' | 'absent' | 'unknown'} State */
/** @typedef {{ state: State, evidence: string[], confidence: number }} Detection */
/** @typedef {Data & Detection & { type: string }} DetectorResult  the detector's parameters, then what it found */
/**
 * @typedef {object} DetectContext
 * @property {string} root                 the project root (the folder holding .vision-ide/)
 * @property {ProjectIndex} index
 * @property {ScanLimits} limits
 * @property {() => Listing} listing        one walk, shared by the detectors of a run
 * @property {ReturnType<typeof revisitContext>} revisit
 * @property {Map<string, unknown>} approvals
 * @property {'run' | 'cached'} commands   run approved commands, or use their last kept result
 * @property {string} visionDir
 * @property {Date} now
 */
/**
 * @typedef {object} ConcernDetection
 * @property {string} id
 * @property {DetectorResult[]} results   the decision check first, then the listed detectors
 * @property {boolean} handled
 * @property {DetectorResult | null} by   the result that handles it
 */

/** A sensor must be at least this sure to count as handling a concern. */
export const HANDLED_CONFIDENCE = 0.6;
/** Bytes of a command's output kept (its end). */
export const OUTPUT_TAIL = 8 * 1024;

/** @param {unknown} v @returns {v is Data} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {string} s @param {number} max */
const clip = (s, max) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);

/** @param {string[]} evidence @param {number} confidence @returns {Detection} */
const present = (evidence, confidence) => ({ state: 'present', evidence, confidence });
/** @param {string[]} evidence @param {number} confidence @returns {Detection} */
const absent = (evidence, confidence) => ({ state: 'absent', evidence, confidence });
/** @param {string[]} evidence @returns {Detection} */
const unknown = (evidence) => ({ state: 'unknown', evidence, confidence: 0 });

/**
 * @param {string} visionDir
 * @param {{ index?: ProjectIndex, now?: Date, limits?: ScanLimits, commands?: 'run' | 'cached' }} [options]
 * @returns {DetectContext}
 */
export function detectContext(visionDir, { index = buildIndex(visionDir), now = new Date(), limits = SCAN_LIMITS, commands = 'run' } = {}) {
  const root = dirname(visionDir);
  /** @type {Listing | undefined} */
  let listing;
  return {
    root,
    index,
    limits,
    listing: () => (listing ??= listFiles(root, limits)),
    revisit: revisitContext(index, now),
    approvals: readApprovals(visionDir),
    commands,
    visionDir,
    now,
  };
}

/** Files named by a path parameter; `unknown` when none can be judged. */
const OUTSIDE = (/** @type {string[]} */ paths) => `${listOf(paths)} ${paths.length === 1 ? 'is' : 'are'} outside the project and never read`;

/**
 * The lines of the files that match, as a detection, for config_contains, ci_step and
 * code_pattern. `found` and `none` build the answer once the files were read.
 * @param {DetectContext} ctx
 * @param {string[]} files
 * @param {string} pattern
 * @param {(hits: string[]) => Detection} found
 * @param {(notes: string[]) => Detection} none
 * @returns {Detection}
 */
function grepDetection(ctx, files, pattern, found, none) {
  const reader = new Reader(ctx.root, ctx.limits);
  const { hits, read } = reader.grep(files, new RegExp(pattern));
  if (hits.length) return found(hits.map(hitLine));
  if (reader.stopped || read === 0) return unknown(reader.notes().length ? reader.notes() : ['no file could be read']);
  return none(reader.notes());
}

/** @type {Record<string, (det: Data, ctx: DetectContext, concern: string) => Detection | Promise<Detection>>} */
const DETECTORS = {
  file_exists(det, ctx) {
    const spec = String(det.path);
    const { files, capped, outside } = findFiles(spec, ctx.root, ctx.listing);
    if (files.length) return present([`found ${listOf(files)}`], 0.9);
    if (capped) return unknown([`no match for ${spec} among the files seen; ${capNote(ctx.limits)}`]);
    if (outside.length) return unknown([`nothing matches ${spec} inside the project`, OUTSIDE(outside)]);
    return absent([`nothing matches ${spec}`], 0.9);
  },

  config_contains(det, ctx) {
    const spec = String(det.file);
    const { files, capped, outside } = findFiles(spec, ctx.root, ctx.listing);
    if (!files.length) {
      if (capped) return unknown([`no ${spec} among the files seen; ${capNote(ctx.limits)}`]);
      if (outside.length) return unknown([OUTSIDE(outside)]);
      return absent([`there is no ${spec}`], 0.7);
    }
    return grepDetection(ctx, files, String(det.pattern), (hits) => present(hits, 0.9),
      (notes) => absent([`no line of ${listOf(files)} matches /${det.pattern}/`, ...notes], 0.8));
  },

  ci_step(det, ctx) {
    const { files } = findFiles(CI_FILES.join('|'), ctx.root, ctx.listing);
    if (!files.length) return absent(['no CI configuration (GitHub Actions, GitLab CI, CircleCI, Azure Pipelines, Bitbucket, Jenkins, Travis, Buildkite, Drone, Woodpecker, Forgejo, Gitea, Cloud Build, AppVeyor)'], 0.7);
    return grepDetection(ctx, files, String(det.matches), (hits) => present(hits, 0.9),
      (notes) => absent([`no line of ${listOf(files)} matches /${det.matches}/`, ...notes], 0.8));
  },

  code_pattern(det, ctx) {
    const spec = String(det.glob);
    const wantAbsent = det.expect === 'absent';
    const { files, capped, outside } = findFiles(spec, ctx.root, ctx.listing);
    if (!files.length) {
      if (capped) return unknown([`no file matching ${spec} among the files seen; ${capNote(ctx.limits)}`]);
      if (outside.length) return unknown([OUTSIDE(outside)]);
      const why = [`no file matches ${spec}`];
      return wantAbsent ? present(why, 0.5) : absent(why, 0.5);
    }
    const capWarning = capped ? [capNote(ctx.limits)] : [];
    const reader = new Reader(ctx.root, ctx.limits);
    const { hits, read } = reader.grep(files, new RegExp(String(det.pattern)));
    if (hits.length) return wantAbsent ? absent(hits.map(hitLine), 0.8) : present(hits.map(hitLine), 0.7);
    if (reader.stopped || read === 0 || capped) return unknown([...(read === 0 && !reader.notes().length ? ['no file could be read'] : []), ...capWarning, ...reader.notes()]);
    const why = [`no line of ${files.length} file${files.length === 1 ? '' : 's'} matching ${spec} matches /${det.pattern}/`, ...reader.notes()];
    // Finding no case is weak evidence of the practice: never enough to call it handled.
    return wantAbsent ? present(why, 0.5) : absent(why, 0.6);
  },

  async command_passes(det, ctx, concern) {
    const cmd = String(det.cmd);
    const hash = commandHash(cmd);
    if (!ctx.approvals.has(hash)) return unknown([`needs approval: the user approves this command on the page before it ever runs (${clip(cmd, 120)})`]);
    if (ctx.commands === 'cached') {
      const last = readCommandResults(ctx.visionDir).get(hash);
      if (!last) return unknown([`approved, not run yet (vision-ide detect ${concern} runs it)`]);
      return { state: /** @type {State} */ (last.state), evidence: [...last.evidence, `as of ${last.at} (vision-ide detect ${concern} runs it again)`], confidence: last.confidence };
    }
    const found = await runApproved(cmd, ctx.root, Number.isInteger(det.timeout) ? Number(det.timeout) : DEFAULT_TIMEOUT);
    saveCommandResult(ctx.visionDir, hash, found, ctx.now);
    return found;
  },

  graph_check(det, ctx) {
    const rule = GRAPH_RULES[String(det.rule)];
    return rule ? rule.check(ctx.index) : unknown([`there is no graph rule "${det.rule}"`]);
  },

  decision_exists(_det, ctx, concern) {
    const { live, due } = concernDecisions(ctx.index, concern, ctx.revisit);
    /** @param {import('../index.js').IndexedRecord} d */
    const name = (d) => `${d.id} (${d.data.status}: ${clip(String(d.data.title), 80)})`;
    if (live.length) return present([`decided in ${listOf(live.map(name))}`], 1);
    if (due.length) return absent(due.map((d) => `${name(d.decision)} is due to be looked at again: ${d.why.join('; ')}`), 1);
    return absent([`no decision lists ${concern}`], 1);
  },

  reviewer_rubric(det) {
    return unknown([`the agent judges this in review: ${clip(String(det.rubric), 160)}`]);
  },
};

/** The CI configuration files ci_step reads. */
export const CI_FILES = Object.freeze([
  '.github/workflows/*.yml', '.github/workflows/*.yaml', '.gitlab-ci.yml', '.circleci/config.yml', 'azure-pipelines.yml',
  'bitbucket-pipelines.yml', 'Jenkinsfile', '.travis.yml', '.buildkite/*.yml', '.buildkite/*.yaml', '.drone.yml',
  '.woodpecker.yml', '.woodpecker/*.yml', '.forgejo/workflows/*.yml', '.gitea/workflows/*.yml', 'cloudbuild.yaml', 'appveyor.yml',
]);

/**
 * Run one detector; an unexpected failure is `unknown`, never a crash.
 * @param {Data} det
 * @param {DetectContext} ctx
 * @param {string} concern
 * @returns {Promise<DetectorResult>}
 */
export async function runDetector(det, ctx, concern) {
  const type = String(det.type);
  const detect = Object.hasOwn(DETECTORS, type) ? DETECTORS[type] : null;
  /** @type {Detection} */
  let found;
  try {
    found = detect ? await detect(det, ctx, concern) : unknown([`there is no detector type "${type}"`]);
  } catch (err) {
    found = unknown([`the detector failed: ${err instanceof Error ? err.message : String(err)}`]);
  }
  return { ...det, type, ...found };
}

/**
 * Run a concern's detectors and say whether it is handled.
 * @param {Concern} concern
 * @param {DetectContext} ctx
 * @returns {Promise<ConcernDetection>}
 */
export async function detectConcern(concern, ctx) {
  const listed = (Array.isArray(concern.data.detectors) ? concern.data.detectors : []).filter(isMap).filter((d) => d.type !== 'decision_exists');
  /** @type {DetectorResult[]} */
  const results = [];
  for (const det of [{ type: 'decision_exists' }, ...listed]) results.push(await runDetector(det, ctx, concern.id));
  const by = results[0].state === 'present' ? results[0] : handlingSensor(results);
  return { id: concern.id, results, handled: by !== null, by };
}

/**
 * The first sensor that shows the practice in place: any detector but the decision check
 * and the rubric, `present` with confidence ≥ HANDLED_CONFIDENCE, and no counter-example.
 * @param {DetectorResult[]} results
 * @returns {DetectorResult | null}
 */
export function handlingSensor(results) {
  if (counterExample(results)) return null;
  return results.find((r) => r.type !== 'decision_exists' && r.type !== 'reviewer_rubric' && r.state === 'present' && r.confidence >= HANDLED_CONFIDENCE) ?? null;
}

/**
 * A result that found a case of the practice missing, sure enough to count: a
 * `code_pattern` with `expect: absent` that matched (a key in the code), or a graph rule
 * that names nodes. It outweighs any sensor that is present: ignoring `.env` doesn't
 * handle a key that is already in the code.
 * @param {DetectorResult[]} results
 * @returns {DetectorResult | null}
 */
export function counterExample(results) {
  return results.find((r) => r.state === 'absent' && r.confidence >= HANDLED_CONFIDENCE
    && ((r.type === 'code_pattern' && r.expect === 'absent') || r.type === 'graph_check')) ?? null;
}

/**
 * Run an approved command and judge it: exit 0 is present, another exit absent (with the
 * last lines of its output), a timeout or a failure to start unknown.
 * @param {string} cmd @param {string} root @param {number} timeout  seconds
 * @returns {Promise<Detection>}
 */
async function runApproved(cmd, root, timeout) {
  const r = await runCommand(cmd, root, timeout * 1000);
  const secs = `${Math.round(r.ms / 100) / 10} s`;
  if (r.error) return unknown([`could not start: ${r.error}`]);
  if (r.timedOut) return unknown([`timed out after ${timeout} s; stopped`]);
  if (r.code === 0) return present([`exit 0 in ${secs}`], 0.95);
  const tail = r.output.split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).map((l) => clip(l, 160));
  return absent([`${r.code === null ? `stopped by ${r.signal}` : `exit ${r.code}`} in ${secs}`, ...tail], 0.9);
}

/**
 * Run a shell command from the project root: no input, `CI=true` (so test runners don't
 * start a watch mode), killed with its children when the time is up. Only the last
 * OUTPUT_TAIL bytes of its output are kept.
 * @param {string} cmd
 * @param {string} cwd
 * @param {number} timeoutMs
 * @returns {Promise<{ code: number | null, signal: string | null, timedOut: boolean, ms: number, output: string, error?: string }>}
 */
export function runCommand(cmd, cwd, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve) => {
    const posix = process.platform !== 'win32';
    const child = spawn(cmd, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: 'true' }, detached: posix, windowsHide: true });
    let output = '';
    let timedOut = false;
    /** @param {Buffer} chunk */
    const keep = (chunk) => {
      output = (output + chunk.toString('utf8')).slice(-OUTPUT_TAIL);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (posix && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        // already gone
      }
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: null, signal: null, timedOut: false, ms: Date.now() - started, output, error: err.message });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, timedOut, ms: Date.now() - started, output });
    });
  });
}

/**
 * `vi detect` as text: one line per detector, then whether the concern is handled.
 * @param {Concern} concern
 * @param {ConcernDetection} found
 * @param {string} severity  for the current profile
 * @returns {string}
 */
export function formatDetection(concern, found, severity) {
  const lines = [`${concern.id}: ${concern.data.title} [${concern.source === 'project' ? `project file .vision-ide/${concern.file}` : 'shipped'}; severity ${severity}]`];
  for (const r of found.results) {
    const conf = r.state === 'unknown' ? '' : ` (${r.confidence})`;
    lines.push(`- ${describeDetector(r)}: ${r.state}${conf}: ${r.evidence.join('; ')}`);
  }
  const against = found.by ? null : counterExample(found.results);
  lines.push(found.by ? `handled: yes, by ${describeDetector(found.by)}` : against ? `handled: no, ${describeDetector(against)} found a case` : 'handled: no');
  return `${lines.join('\n')}\n`;
}

/** @param {Data} det @returns {string} the type and its main parameter */
export function describeDetector(det) {
  switch (det.type) {
    case 'decision_exists': return 'decision';
    case 'file_exists': return `file_exists ${det.path}`;
    case 'config_contains': return `config_contains ${det.file} /${det.pattern}/`;
    case 'ci_step': return `ci_step /${det.matches}/`;
    case 'code_pattern': return `code_pattern ${det.glob} /${det.pattern}/${det.expect === 'absent' ? ' (expect absent)' : ''}`;
    case 'command_passes': return `command_passes "${clip(String(det.cmd), 80)}"`;
    case 'graph_check': return `graph_check ${det.rule}`;
    case 'reviewer_rubric': return 'reviewer_rubric';
    default: return String(det.type);
  }
}
