---
id: api
title: API server
graph: system
status: sketched
summary: Express server with the habit and tick routes.
edges:
  - {to: db, kind: reads-writes}
code: [server/**]
level: container
---
