// @ts-check
/**
 * `vision-ide issues` (design §16.2): the issues that wait to be woven into the work graph.
 *   issues [--all] [--json]              the new ones
 *   issues check [--no-github]           compare the sources with the list
 *   issues add                           a YAML list on stdin: source, key, title, url or file
 *   issues map <id…> --node <node>       they are in the work graph now
 *   issues dismiss <id…> [--why text]    they don't matter; never shown again
 *     --from <file or source>            instead of ids: all the new ones from there
 *   issues restore <id…>                 new again
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { buildIndex } from '../lib/index.js';
import { checkIssues, formatIssues, markIssues, mergeIssues, readIssues, writeIssues } from '../lib/issues.js';
import { findProject } from '../lib/project.js';
import { parseYamlValue } from '../lib/yaml-io.js';

/** @param {string[]} argv @returns {number} */
export function run(argv) {
  const { values, positionals: [action, ...ids] } = parseArgs({
    args: argv, allowPositionals: true, strict: true,
    options: {
      all: { type: 'boolean', default: false }, json: { type: 'boolean', default: false }, 'no-github': { type: 'boolean', default: false },
      node: { type: 'string' }, from: { type: 'string' }, why: { type: 'string' }, dir: { type: 'string' },
    },
  });
  /** @param {string} message */
  const fail = (message) => {
    process.stderr.write(`vision-ide issues: ${message}\n`);
    return 1;
  };
  const project = findProject(values.dir ?? process.cwd());
  if (!project) return fail('no .vision-ide/ folder here or above (run init first)');
  const { root, visionDir } = project;
  switch (action) {
    case undefined: {
      const issues = readIssues(visionDir);
      process.stdout.write(values.json ? `${JSON.stringify(issues, null, 2)}\n` : formatIssues(issues, values.all ? Infinity : undefined));
      return 0;
    }
    case 'check': {
      const { issues, added, dropped, notes } = checkIssues(root, visionDir, { github: !values['no-github'] });
      if (values.json) process.stdout.write(`${JSON.stringify({ added: added.length, dropped, notes })}\n`);
      else process.stdout.write(`${added.length} found since the last check${dropped ? `, ${dropped} gone` : ''}\n${notes.map((n) => `${n}\n`).join('')}${added.length ? formatIssues(issues, values.all ? Infinity : undefined) : ''}`);
      return 0;
    }
    case 'add': {
      let list;
      try {
        list = parseYamlValue(readFileSync(0, 'utf8'));
      } catch (err) {
        return fail(`stdin is not valid YAML: ${/** @type {Error} */ (err).message}`);
      }
      if (!Array.isArray(list) || !list.length) return fail('give a YAML list on stdin; each item needs source, key and title');
      for (const [i, x] of list.entries()) {
        if (!x || typeof x !== 'object' || !['source', 'key', 'title'].every((k) => ['string', 'number'].includes(typeof x[k]) && String(x[k]).trim())) return fail(`item ${i + 1} needs source, key and title`);
        if (!/^[a-z][a-z0-9-]*$/.test(x.source) || ['docs', 'code', 'github'].includes(x.source)) return fail(`item ${i + 1}: source is a tracker's name such as jira, or agent for your own findings`);
      }
      const { issues, added } = mergeIssues(readIssues(visionDir), list.map((x) => ({
        source: x.source, key: String(x.key), title: String(x.title).slice(0, 200),
        ...Object.fromEntries(['url', 'file', 'detail'].filter((k) => typeof x[k] === 'string').map((k) => [k, x[k]])),
      })), new Set());
      writeIssues(visionDir, issues);
      process.stdout.write(`${added.length} added, ${list.length - added.length} known already\n`);
      return 0;
    }
    case 'map':
    case 'dismiss':
    case 'restore': {
      if (values.from) {
        const there = readIssues(visionDir).filter((i) => i.status === 'new' && (i.file ?? i.source) === values.from).map((i) => i.id);
        if (!there.length) return fail(`no new issues from ${values.from}`);
        ids.push(...there);
      }
      if (!ids.length) return fail(`${action} needs issue ids (vision-ide issues lists them)`);
      if (action === 'map' && !values.node) return fail('map needs --node <id>: the work node that covers them');
      if (action === 'map' && buildIndex(visionDir).nodes.get(String(values.node))?.graph !== 'work') return fail(`there is no work node "${values.node}"`);
      const status = action === 'map' ? 'mapped' : action === 'dismiss' ? 'dismissed' : 'new';
      const unknown = markIssues(visionDir, ids, { status, node: action === 'map' ? values.node : undefined, why: values.why });
      if (unknown.length) return fail(`no such issue: ${unknown.join(', ')}; nothing was changed`);
      process.stdout.write(`${ids.length} ${status === 'new' ? 'back in the Inbox' : status}\n`);
      return 0;
    }
    default: return fail(`unknown action "${action}"; use check, add, map, dismiss or restore`);
  }
}
