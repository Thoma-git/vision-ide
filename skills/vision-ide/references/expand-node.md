# expand-node: breaking a node down

Turn one node into children small enough to build: each leaf one agent session, with a
check that says when it is done. The shape is the user's call. Grill for what's missing
first, propose the children as a diff, and write nothing until the user accepts.

## context

```
vi render-context billing
```

It prints what you need in fixed sections: the profile and vision, the node with its
ancestors and children, its neighbours, the decisions in force and the open concerns.
Then read the code the node is about: the `code` globs of the system nodes it touches.
What is still undecided (which payment provider, monthly or yearly plans) is for the grill
step, not for you to guess.

## propose

Draft the children, then post them in one `vi say` as a diff, and end your turn.

- **Work leaves:** each has a `type`, which brings its workflow (`task`, `fix`, `research`,
  `prototype`, `decide`, `docs`, `agent-review`, `human-review`), `touches` (the system nodes it
  changes) and `done_when`: 1 to 5 checks, runnable ones first (`cmd: npm test -- plans`).
- **One leaf, one session.** Split a leaf that needs more than about a day of agent work
  or touches more than 4 system nodes. Three to seven children; more means a level in
  between.
- **Order** with `depends-on` only where the order is real; leaves that can run side by
  side don't depend on each other. The work graph stays acyclic.
- **One branch for the group:** when the leaves change code, the parent gets a `branch`
  (`feat/billing`), and the last leaf is a `human-review` that depends on the others. Put an
  `agent-review` before it when a mistake would hurt.
- **A choice still open** becomes a `decide` leaf or a grill question, never a guess
  hidden in a leaf.
- **System nodes** break down into components (`level: component`), with `code` globs
  where the code exists.

```
vi say <<'EOF'
**Breaking down Billing** (a proposal: nothing is written yet). Reply `yes` to write it, or tell me what to change.

+ billing-plans: Plans and prices in the database (task) · touches api, db · done: `npm test -- plans`
+ billing-checkout: Checkout for the paid plan (task) · after billing-plans · touches api, web · done: `npm test -- checkout`; a test card upgrades the account
+ billing-review: You try it before it goes to main (human-review) · after billing-checkout
~ billing-invoices: Invoices: fog → specified, after billing-checkout
EOF
```

`+` is a new node, `~` a changed one, `-` one to drop. Mark the leaves you'd start first.

## write

When the user accepts, or after their corrections, write it all with one patch. Leaves
whose details are all agreed become `ready`; the others stay `sketched`, and their first step,
grilling, settles them (`vi workflow work`). The parent keeps its own status.

```
vi patch <<'EOF'
ops:
  - op: create
    kind: node
    parent: billing
    id: billing-plans
    set:
      title: Plans and prices in the database
      status: ready
      summary: A plans table with the free and the paid plan, read by the API.
      type: task
      touches: [api, db]
      done_when:
        - cmd: npm test -- plans
  - op: create
    kind: node
    parent: billing
    id: billing-checkout
    set:
      title: Checkout for the paid plan
      status: ready
      summary: A checkout page that upgrades the account once the payment succeeds.
      type: task
      touches: [api, web]
      edges:
        - to: billing-plans
          kind: depends-on
      done_when:
        - cmd: npm test -- checkout
        - A test card upgrades the account to the paid plan
EOF
```

If patch rejects it (a cycle, a missing `touches`), fix that and send it again; don't
drop the check. Then the concern check for the node runs: the new shape may need one.
