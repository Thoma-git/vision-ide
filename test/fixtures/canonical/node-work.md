---
id: auth-login
title: Login and session endpoints
graph: work
status: ready
summary: Implement login, logout and refresh endpoints with signed-cookie sessions.
type: task
mode: afk
tags: [security, user-data]
edges:
  - {to: auth-design, kind: depends-on}
  - {to: threat-model, kind: informs}
touches: [backend-auth, backend-database]
done_when:
  - login/logout/refresh endpoints pass integration tests
  - {cmd: npm test -- auth}
decisions: [d-20261217-k3f9]
questions: [q-20261217-x2pd]
owner: agent
x-estimate: 3h
---

Sessions use signed cookies (see d-20261217-k3f9).

## Edge cases
- Refresh with an expired cookie returns 401.
