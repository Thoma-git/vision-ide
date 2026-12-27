---
id: api
title: API server
graph: system
status: sketched
summary: "A small Node server: recipes as JSON, photos on disk."
edges:
  - {to: db, kind: reads-writes}
level: container
decisions: [d-20261201-a1b2]
---
