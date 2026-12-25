// Throwaway spike code (S2.1): sanity check in Node. usage: node spikes/elk/node-check.mjs [out-dir]
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generate } from './model.js';
import { makeView } from './view.js';
import { toElk, countNodes, positions, displacement } from './elkgraph.js';
import { svg } from './render.js';

const require = createRequire(import.meta.url);
const VENDOR = '../../skills/vision-ide/assets/vendor/elkjs';
const ELK = require(`${VENDOR}/elk-api.js`).default;
const { Worker } = require(`${VENDOR}/elk-worker.min.js`);
const elk = new ELK({ workerFactory: (/** @type {string} */ url) => new Worker(url) });

const out = process.argv[2] ?? join(tmpdir(), 'elk-spike');
mkdirSync(out, { recursive: true });
const model = generate();
const nonLeaf = model.nodes.filter((n) => model.nodes.some((m) => m.parent === n.id)).map((n) => n.id);
console.log('model:', model.nodes.length, 'nodes,', model.edges.length, 'edges,', nonLeaf.length, 'containers');
const views = {
  top: makeView(model),
  expand2: makeView(model, { expanded: ['a1', 'a1.f1'] }),
  all: makeView(model, { expanded: nonLeaf }),
  allChains: makeView(model, { expanded: nonLeaf, chains: true }),
};
for (const [name, v] of Object.entries(views)) {
  const g = toElk(v);
  const t = performance.now();
  const r = await elk.layout(g);
  console.log(name, { drawn: countNodes(g), edges: v.edges.length, hidden: v.hidden, reversedPairs: v.reversedPairs, chains: v.blocks.length, ms: Math.round(performance.now() - t), size: [Math.round(r.width), Math.round(r.height)] });
  writeFileSync(`${out}/${name}.svg`, svg(r, { title: name }));
}
const a = await elk.layout(toElk(views.all));
const b = await elk.layout(toElk(views.all));
console.log('same input twice, displacement:', displacement(positions(a), positions(b)));
process.exit(0);
