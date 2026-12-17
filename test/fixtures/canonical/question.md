---
id: q-20261217-x2pd
node: backend-auth
status: answered
created: 2026-12-17T09:58:00Z
round: 3
importance: decide-carefully
blocking: true
template: text-options
prompt: Where should sessions live?
options:
  - key: A
    label: Signed cookies
    detail: Stateless; nothing extra to run.
    ratings: {ux: 4, correctness: 4, risk: 2, cost: 1}
  - key: B
    label: Redis
    detail: Revocable sessions; one more service.
    ratings: {ux: 4, correctness: 5, risk: 3, cost: 3}
recommended: A
reason: Prototype stage; revocation can come later.
answer: {option: A, note: we already run it, at: 2026-12-17T10:01:02Z}
decision: d-20261217-k3f9
---
