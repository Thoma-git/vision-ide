# concern-check: what matters at this project's scale

At each caring moment, raise the few concerns a senior engineer would raise for *this*
project, and nothing else. The ranking does the calibrating: it weighs the profile, the
code and every earlier decision, so a weekend widget hears about two things and a
production SaaS about its one-way doors first. Don't add concerns of your own to the
round, and don't bring up what it left out: those are handled, declined, or not for this
profile.

## rank

```
vi concerns --moment init
```

Use the moment the calling step names (`init`, `expand`, `review`), or the one that
fits: `profile-change` after `patch` printed a profile hint, `preflight` before a leaf
starts, `postflight` after a node is done. With a node (`expand`, `preflight`,
`postflight`), add `--node <id>`.

Each suggestion takes two lines: its severity and score (one-way doors come first), the
risk of skipping it, the strongest evidence (`Seen:`), and when a "no" would come back;
then `now:`, how doing it now rates from 1 to 5 (higher `ux` and `correctness` are
better, higher `risk` and `cost` worse), and its first source.

- **BACK:** the user decided on it before, and the trigger they agreed to has fired.
  Ask again, and quote the old decision and its reason.
- **Asked already:** an open question exists for it. Ask that question again; don't
  store a second one.
- **`unknown: the agent judges this`:** read the code the rubric is about, and raise it
  only if the code doesn't handle it.
- **Nothing to raise:** say so in a line, or not at all, and go on.

## suggest

Store the round with one patch: one question per suggestion, with `source:
concern:<id>` and the options `accept` and `decline`.

```
vi patch <<'EOF'
ops:
  - op: create
    kind: question
    ref: $q1
    set:
      source: concern:automated-tests
      prompt: Write automated tests from the start?
      importance: check
      options:
        - key: accept
          label: Add a test runner now
          detail: Vitest, and a test with each change from here on.
          ratings:
            ux: 3
            correctness: 5
            risk: 1
            cost: 2
        - key: decline
          label: Not now
          detail: Back when this becomes a product.
      recommended: accept
      reason: Regressions go unnoticed, and agents can't check their own changes. No test files yet.
EOF
```

- `prompt`: the concern as a question about this project, in the user's terms.
- `accept`: the first concrete step, with the `now:` ratings. `decline`: when it comes
  back, from the `A no …` part.
- `importance`: `decide-carefully` for a one-way door, `check` for the rest.
- `node`, only when the moment has one; `research: [r-…]` when research backs it.

On the page, the round is in the Inbox now: each card adds the severity, the risk of
skipping, the sources and when a "no" comes back. Point to it in one short `vi say`, naming
the one-way doors, and don't repeat the cards. In the terminal, or when the user prefers
the chat, ask the whole round in one message, numbered, best first, three lines at most
each:

```
vi say <<'EOF'
**Concerns at this stage.** Reply `yes` to take my recommendations, or answer by number.

1. **Write automated tests from the start?** *(check)* Regressions go unnoticed, and agents can't check their own changes. Seen: no test files yet.
   → **Accept**: Vitest, and a test with each change. If no: back when this becomes a product.
   Testing Trophy (Kent C. Dodds) · now: correctness 5/5, cost 2/5
EOF
```

Name a one-way door as one ("hard to change later"). For a concern that is back, start
with the old decision and its reason, then what changed since: "In March you said no to
backups, *nothing to lose yet*. Now customers keep their invoices here."

## verdicts

Verdicts given in the Inbox are recorded already, and don't wake you: `pending` lists them
under `since last wake`. Act on them as below when you next see them.

Record answers given in the chat or the terminal with one `vi answer`, as in the grill
workflow: `choice: accept` or `choice: decline` per question, the user's words in `note`,
and a `revisit` when they name a time ("after launch"). A decline without one gets the concern's default trigger,
and the output line says when it comes back.

```
vi answer <<'EOF'
- question: q-20261217-t3st
  choice: accept
- question: q-20261217-s3cr
  choice: decline
  note: Only I push to this repo.
EOF
```

Then act on what was accepted, in one patch:
- Work it needs becomes a node, or a `done_when` entry on the node it belongs to, with
  `decisions: [d-…]` linking the decision. A `fog` node is enough when it can wait.
- Something you can set up in a minute (a `.gitignore` line), set up now, and say so.

Close with one line: what was added, and what comes back when.
