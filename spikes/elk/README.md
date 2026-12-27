# elkjs layout spike (S2.1)

Throwaway code, never shipped. It answers design §14 V6: can the vendored elkjs 0.12.2
lay out a work graph of about 300 nodes in 4 levels, in a Web Worker, fast enough and
stably enough for the Phase 1 UI?

## Run it

```
node spikes/elk/run.mjs          # headless Chrome: numbers and screenshots into results/
node spikes/elk/node-check.mjs   # the same layouts in Node, SVGs into a temp folder
```

`run.mjs` serves `bench.html` on 127.0.0.1, starts a fresh headless Chrome per cold
measurement (own profile), drives it over the DevTools protocol with Node's built-in
WebSocket, and writes `results/results.json` and the PNGs. No dependencies.

## What it builds

- `model.js`: a generated work graph, seed 7: 6 areas → 24 features → 72 groups → 214
  tasks (316 nodes, 173 edges). Tasks follow each other inside a group, and edges also
  join groups, features and areas, some across every level.
- `view.js`: what one view shows, a rough prototype of `shared/lift.js` and
  `shared/chains.js`:
  - edge lifting: each edge goes to the nearest visible ancestors; duplicates merge into
    one edge with a count and kinds; edges inside one visible node are not drawn;
  - chains: runs of at least 3 tasks in one group where each step is the only edge out of
    the one before and the only edge into the next, collapsed into one block.
- `elkgraph.js`: a view as an ELK graph (`layered`, `RIGHT`, `INCLUDE_CHILDREN`), each
  edge in the lowest common container; the layout variants compared; the stability
  measures.
- `render.js`: an SVG of the result. Lifted edges are dashed red with their count; chains
  are dashed blocks.

## Results (Chrome 156, headless, AMD Ryzen 7 PRO 5850U)

**Time.** Medians of 5 warm runs; cold is the first layout in a fresh browser.

| View | Nodes drawn | Warm | Cold |
|---|---|---|---|
| top level (6 areas) | 6 | 5 ms | 145 ms (a new worker, caches warm) |
| drill into an area / a feature | 3–4 | 1 ms | |
| expand an area, then a feature, in place | 10 / 13 | 5–6 ms | |
| one area with all its levels open | 51 | 15 ms | |
| everything open | 316 | 150 ms | 440 ms (fresh browser) |
| everything open, chains collapsed (17 chains) | 278 | 128 ms | |
| every level on its own (103 drill-in views) | ≤ 6 each | 103 ms in all, 4 ms the largest | |

Starting the worker costs about 110 ms of each cold time; turning the model into the ELK
graph (lifting, chains) about 1–2 ms.

**Stability.** One change, then a new layout. *Order kept* is the share of node pairs
whose left/right and above/below relation stayed the same.

| Change | default | model order | semi-interactive | interactive |
|---|---|---|---|---|
| a task added after a group's last task (316 nodes) | 97.6% kept, 192 moved > 50 px (a uniform 76 px shift) | **99.7%**, 297 moved by the same 76 px | = default | 86.6%; one node 1,543 px |
| a task whose prerequisite is in another area | 33.4%, median move 658 px | **67.5%**, 454 px | = default | 99.5% |
| expand an area in place (the other 5 areas) | 86.7%, ~280 px | 86.7%, ~230 px | = default | 40% |
| then a feature inside it | 88.9% | **91.1%** | = default | 11% |
| one flat level of 40 features, one added | 77.9%, 23 moved > 50 px | **100%, none moved** | = default | 81%; one node 808 px |

- *semi-interactive* (`crossingMinimization.semiInteractive` with the old positions)
  changed nothing at all with `INCLUDE_CHILDREN`.
- *interactive* layering and crossing minimisation throw `UnsupportedGraphException` with
  `INCLUDE_CHILDREN`; the numbers above are with `SEPARATE_CHILDREN`, which no longer lays
  out the levels together.
- `forceNodeModelOrder` on top of model order gave the same numbers as model order.

**Screenshots** (model order): `results/top.png`, `results/expand2.png`,
`results/area.png`, `results/area-all.png`, `results/allChains.png` (a crop of the left
2,400 px) and `results/all.png` (all 316 nodes: 19,400 × 2,200 px, shown at 12%).

## Verdict: go

elkjs in a worker is fast enough for every view the UI needs, and its layered layout reads
well with nested containers and lifted edges. What changes for Phase 1 (T1.2):

1. **Stability comes from model order, not position hints.** Set
   `elk.layered.considerModelOrder.strategy: NODES_AND_EDGES` and give children in a
   stable order (as stored). Hints don't work with `INCLUDE_CHILDREN`.
2. **Animate moves.** Expanding in place has to push the neighbours aside (200–300 px
   here); a short transition from the old positions to the new lets the eye follow.
3. **Never draw everything open.** All 316 nodes make a strip 19,400 px wide. Drill-in
   and expand in place keep a view to tens of nodes, which lay out in 1–15 ms.
4. **Start the worker when the page loads**, so the first layout doesn't wait the 110 ms.
5. **Give edge counts to ELK as labels with a size**, so it places them; drawn at a bend
   point they collide with arrowheads.
