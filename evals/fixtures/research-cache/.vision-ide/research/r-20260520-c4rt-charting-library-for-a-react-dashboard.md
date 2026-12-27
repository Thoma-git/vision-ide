---
id: r-20260520-c4rt
question: Which charting library for a React analytics dashboard?
created: 2026-05-20T09:00:00Z
recheck_after: 2026-08-18
sources:
  - {url: https://recharts.org/en-US/, title: Recharts documentation, accessed: 2026-05-20}
  - {url: https://echarts.apache.org/en/index.html, title: Apache ECharts, accessed: 2026-05-20}
nodes: [dashboard]
---

As of May 2026: Recharts for a dashboard of this size (declarative React components, SVG,
enough for a few thousand points per chart). Apache ECharts when charts must draw large
datasets (canvas). Look again before picking: both release often.
