# review: is the plan still right?

A review checks the model against the code, the world and the user's plans, and ends
with a short list of proposed changes for the user to accept. It changes nothing by
itself: what the user accepts is written afterwards, through `patch` and `answer`.

## lint

```
vi lint
```

It lists what has gone stale, one line each:
- `code-drift`: a done node whose code changed after its file did. Read what changed
  (`git log` on its `code` globs) and check that the node still says what the code does.
  If it does, propose setting `reconciled` to today; if not, propose the edit.
- `research-expired`: `vi research <id>` shows which decisions cite the note. If one
  does, the research step refreshes it.
- `decision-revisit-due`: the trigger fired. The concern check brings back the concerns
  it was about; any other such decision goes in the report as "look at this again".
- `decision-orphaned`: every node it was about was dropped. Propose superseding it.
- `question-stale`: ask it again, or propose withdrawing it.

## fit

Read the profile in `project.md` against what the user has said lately: who will use it,
for how long, and what data it holds. If it no longer fits, propose the new values first,
as one short round, and update it once the user agrees: the concern check depends on the
profile, and `patch` then says what comes back.

## report

One `vi say`, numbered, the most important first, about seven items at most. For each:
what you found, the evidence (a file, a decision, a note), and the change you propose,
worded so that "yes" accepts it.

```
vi say <<'EOF'
**Review before the beta.** Reply `yes` to all, or answer by number.

1. **The map is behind the code** *(check)*: `src/billing/` gained a refund route since the `billing` node was last reconciled. → Add refunds to the node and mark it reconciled.
2. **An old question** *(skim)*: q-20261103-m4ht (invoice numbering) has been open five weeks and blocks `invoices`. → Take my recommendation: one sequence per year.
3. **Real customer emails in the seed file** *(check)*: `db/seed.sql`. → Accept no-real-personal-data: generated data instead.
EOF
```

- The concern check's suggestions go in as items, with the questions it stored.
- If nothing needs changing, say so in two lines; don't invent work.
- Record the answers as usual: `vi answer` for stored questions, one patch for the
  rest.
