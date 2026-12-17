---
id: d-20261217-k3f9
title: Use signed cookies for sessions
status: accepted
created: 2026-12-17T10:01:02Z
source: q-20261217-x2pd
chosen: Signed cookies
alternatives: [Redis sessions, JWT in localStorage]
nodes: [backend-auth]
concerns: [secrets-handling]
durable: true
revisit: {profile: {ambition: [production]}, node_done: backend-auth}
---

Stateless, no extra service to run at the prototype stage. Revisit when we scale out.
