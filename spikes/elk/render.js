// Throwaway spike code (S2.1): a laid-out ELK graph → an SVG string, for screenshots.

import { positions, allEdges } from './elkgraph.js';

const esc = (/** @type {string} */ s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const HUES = [210, 25, 140, 280, 50, 340];

/** @param {any} g laid-out graph @param {{title?: string}} [opts] */
export function svg(g, { title = '' } = {}) {
  const pos = positions(g);
  const nodes = [];
  const index = new Map();
  const walk = (/** @type {any} */ n) => { for (const c of n.children ?? []) { index.set(c.id, c); walk(c); } };
  walk(g);
  const pad = 20;
  const top = title ? 34 : 0;
  const W = Math.ceil(g.width + 2 * pad);
  const H = Math.ceil(g.height + 2 * pad + top);
  // Containers first (outer to inner), then leaves on top.
  const sorted = [...pos].sort((a, b) => a[1].depth - b[1].depth);
  for (const [id, p] of sorted) {
    const n = index.get(id);
    const area = Number((/^a(\d+)/.exec(id.replace(/^chain:/, '')) ?? [0, 1])[1]) - 1;
    const hue = HUES[area % HUES.length];
    const label = esc(n.labels?.[0]?.text ?? id);
    const x = p.x + pad;
    const y = p.y + pad + top;
    if (n.children?.length) {
      nodes.push(`<rect x="${x}" y="${y}" width="${p.w}" height="${p.h}" rx="6" fill="hsl(${hue} 40% ${96 - p.depth * 3}%)" stroke="hsl(${hue} 30% 60%)"/>`,
        `<text x="${x + 8}" y="${y + 17}" class="c">${label}</text>`);
    } else if (id.startsWith('chain:')) {
      nodes.push(`<rect x="${x}" y="${y}" width="${p.w}" height="${p.h}" rx="5" fill="hsl(${hue} 55% 88%)" stroke="hsl(${hue} 40% 40%)" stroke-width="2" stroke-dasharray="6 3"/>`,
        `<text x="${x + 8}" y="${y + p.h / 2 + 4}" class="l">⛓ ${esc(id.slice(6).replace(/^a/, 'Task ').replace(/\.[fgt]/g, '.'))} · ${label}</text>`);
    } else {
      const closed = (n.width ?? 0) > 160;
      nodes.push(`<rect x="${x}" y="${y}" width="${p.w}" height="${p.h}" rx="5" fill="hsl(${hue} 60% ${closed ? 80 : 92}%)" stroke="hsl(${hue} 40% 45%)"${closed ? ' stroke-width="2"' : ''}/>`,
        `<text x="${x + 8}" y="${y + p.h / 2 + 4}" class="l">${closed ? '▸ ' : ''}${label}</text>`);
    }
  }
  const edges = [];
  for (const e of allEdges(g)) {
    for (const s of e.sections ?? []) {
      const pts = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((q) => `${q.x + pad},${q.y + pad + top}`);
      const lifted = !e.real || e.count > 1;
      edges.push(`<polyline points="${pts.join(' ')}" class="${lifted ? 'el' : 'e'}" marker-end="url(#a)"${e.count > 1 ? ` stroke-width="${Math.min(4, 1 + Math.log2(e.count))}"` : ''}/>`);
      if (e.count > 1) {
        const m = s.bendPoints?.[Math.floor((s.bendPoints.length - 1) / 2)] ?? s.startPoint;
        edges.push(`<text x="${m.x + pad + 3}" y="${m.y + pad + top - 3}" class="n">×${e.count}</text>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<style>.l{font:12px system-ui,sans-serif;fill:#222}.c{font:600 12px system-ui,sans-serif;fill:#333}.n{font:600 10px system-ui,sans-serif;fill:#b33}.e{fill:none;stroke:#555;stroke-width:1.2}.el{fill:none;stroke:#b33;stroke-width:1.4;stroke-dasharray:4 2}.t{font:600 15px system-ui,sans-serif;fill:#111}</style>
<defs><marker id="a" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#555"/></marker></defs>
<rect width="100%" height="100%" fill="#fff"/>
${title ? `<text x="${pad}" y="24" class="t">${esc(title)}</text>` : ''}
${nodes.join('\n')}
${edges.join('\n')}
</svg>`;
}
