# Vendored: yaml 2.9.1

| | |
|---|---|
| Package | [`yaml`](https://github.com/eemeli/yaml) 2.9.1 by Eemeli Aro |
| Licence | ISC (`LICENSE`) |
| Source | https://registry.npmjs.org/yaml/-/yaml-2.9.1.tgz |
| Tarball integrity | `sha512-3NxN8+78OdzbT7C/WjGsyfPAtJaN3FNDsWxv7Y7mcDsT/oOmgW8BpyQQFFBnvZE3j9Y2Sdz1ULFLezL7Eb2yFw==` |
| Vendored | 2026-12-17 |

**What was taken, unmodified:** the package's ES-module browser build: `browser/dist/` →
`dist/`, `browser/index.js` → `index.js`, `browser/package.json` → `package.json` (it only
sets `"type": "module"`), and `LICENSE`. That build has no imports outside itself, so the
same copy works in Node and in the browser: `import YAML from './index.js'`.

**Why vendored:** vision-ide has no runtime dependencies (docs/design.md §3). Updating it
means replacing these files from a new tarball and regenerating `SHA256SUMS`; it needs the
owner's approval.

`SHA256SUMS` lists every file in this folder except this one and itself
(`sha256sum -c SHA256SUMS` checks them); `test/vendor.test.js` enforces it.
