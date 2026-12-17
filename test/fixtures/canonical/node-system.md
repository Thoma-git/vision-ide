---
id: backend-auth
title: Authentication
graph: system
status: specified
summary: Issues and checks sessions for every API request.
tags: [security]
edges:
  - {to: backend-database, kind: reads-writes}
code: [src/auth/**, src/middleware/session.ts]
level: component
---

Owns login, logout and session refresh.
