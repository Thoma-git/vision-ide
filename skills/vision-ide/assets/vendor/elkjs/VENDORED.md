# Vendored: elkjs 0.12.2

| | |
|---|---|
| Package | [`elkjs`](https://github.com/kieler/elkjs) 0.12.2 (Eclipse Layout Kernel, Kiel University and others) |
| Licence | `EPL-2.0 OR GPL-3.0-or-later` (`LICENSE.md`, EPL-2.0 text) |
| Source | https://registry.npmjs.org/elkjs/-/elkjs-0.12.2.tgz |
| Tarball integrity | `sha512-YC42gyUwsOeKWB/EVTr1abEnNhDEoz+qeLshCBufNW0qrJPcxk+/s1lih4Sbke4BOgjficJGvJ2D9jL/QTC/ew==` |
| Vendored | 2026-12-17 |

**What was taken, unmodified:** `lib/elk-api.js`, `lib/elk-worker.min.js` and
`LICENSE.md`. These files must stay unmodified: changes to them would fall under
EPL-2.0. Shipping them unmodified alongside MIT code is compatible (docs/design.md §3).

**Added by vision-ide:** `package.json` (`{"type": "commonjs"}`), because both files are
CommonJS/UMD and the skill folder is `"type": "module"`.

**How it is used:** in the browser, load `elk-api.js` with a script tag (global `ELK`) and
pass `workerUrl: 'elk-worker.min.js'` so layout runs in a Web Worker. In Node (tests,
spike), `require('./elk-api.js').default` with
`workerFactory: url => new (require('./elk-worker.min.js').Worker)(url)`, the same thing
elkjs's own Node entry point does.

**Why vendored:** see `../yaml/VENDORED.md`. `elk.bundled.js` was left out on purpose:
it duplicates the worker code (another 1.6 MB).

`SHA256SUMS` lists every file in this folder except this one and itself;
`test/vendor.test.js` enforces it.
