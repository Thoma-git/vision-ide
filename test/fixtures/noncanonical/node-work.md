---
# a comment: not preserved, only patch writes these files
owner: agent
x-estimate: "3h"
title: 'Login and session endpoints'
id: auth-login
graph: work
status: ready
summary: "Implement login, logout and refresh endpoints with signed-cookie sessions."
type: task
mode: afk
level: null
code: []
tags:
  - security
  - user-data
edges:
  - to: auth-design
    kind: depends-on
  - kind: informs
    to: threat-model
touches: [ backend-auth , backend-database ]
done_when:
  - "login/logout/refresh endpoints pass integration tests"
  - cmd: npm test -- auth
decisions: [d-20261217-k3f9]
questions:
  - q-20261217-x2pd
inferred:
---



Sessions use signed cookies (see d-20261217-k3f9).

## Edge cases
- Refresh with an expired cookie returns 401.


