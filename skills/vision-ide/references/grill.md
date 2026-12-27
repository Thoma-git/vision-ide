# grill: asking what you can't find out yourself

Grill whenever you lack something you need for the next step; the user doesn't have to
ask for it. A good round settles the most with the fewest words from the user: they
should be able to answer "yes", or a few short corrections.

## frontier

Work out what to ask before asking anything.

- **Facts are your job.** Read the code, the docs and the model; `vi research` finds
  earlier research, and a research subagent can look up what's outside the repo. Never
  ask the user what you can find out.
- **Decisions are the user's:** scope, priorities, taste, trade-offs, and anything hard
  to undo.
- **The frontier** is every open decision whose prerequisites are settled. Ask all of it
  in one round. A question whose answer depends on another open question waits for the
  next round.
- **No filler.** If the answer wouldn't change what you do next, don't ask.
- **Contradictions:** if what the user says now contradicts an earlier decision, say so
  and ask again about the earlier one in this round, rather than quietly picking one.

## record

Store the round's questions with one patch before you ask, so they outlast this
conversation and block what they should block. Name them `$q1`, `$q2`, … in round order:
the patch output maps each name to its id (`created $q1 = q-…`).

```
vi patch <<'EOF'
ops:
  - op: create
    kind: question
    ref: $q1
    set:
      node: auth
      prompt: Where do sessions live?
      importance: decide-carefully
      blocking: true
      options:
        - key: A
          label: Signed cookies
          detail: Nothing extra to run.
        - key: B
          label: Redis
          detail: Sessions can be revoked; one more service to run.
      recommended: A
      reason: One server, and nothing needs revoking yet.
EOF
```

- `blocking: true` when the node can't move on without the answer: it shows as blocked
  until then.
- Leave out `node` for a question about the whole project.
- Questions about the profile or the vision get no records: their answers go straight
  into `project.md` (`update` with `kind: profile`).

## ask

A round has about five questions at most (the setup questions take up to ten). **On the page**, the stored questions are cards
in the Inbox already, with their options, ratings and your recommendation. Don't repeat
them; one `vi say` says how many there are and where to slow down:

```
vi say <<'EOF'
Four questions about auth are in your **Inbox**. Where sessions live is the one to think about; for the rest my recommendations are safe.
EOF
```

**In the terminal**, for questions you didn't store, or when the user prefers the chat, ask
in full, in one message: numbered, the most important first, each with a recommendation
worded so that "yes" accepts it.

```
vi say <<'EOF'
**Auth, round 1.** Reply `yes` to take my recommendations, or answer by number.

1. **Where do sessions live?** *(decide carefully)*
   A. Signed cookies: nothing extra to run · B. Redis: revocable, one more service
   → **A**: one server, and nothing needs revoking yet.
2. **Limit login attempts?** *(check)* → **Yes, 5 a minute**: cheap now, painful after an incident.
EOF
```

- Put the importance in front, so the user knows where to slow down: *skim*, *check*,
  *decide carefully*, or *your call* (taste: you have no recommendation).
- Give options only where there are real alternatives: two to four, each with a one-line
  trade-off. The user can always answer in their own words instead. `vi templates
  text-options` prints every field, and how to rate options when that helps to compare.

## answers

When the user answers, in the page's chat or in the terminal, record the whole round
with one command. "Yes" means each question's recommended option.

```
vi answer <<'EOF'
- question: q-20261217-x2pd
  choice: A
- question: q-20261217-aa01
  choice: decline
  note: Not before launch.
  revisit:
    profile:
      audience: [public]
- question: q-20261217-b7kq
  note: Use magic links instead.
EOF
```

- `choice` is an option key, or `accept` / `decline` for a suggestion. Leave it out
  when the user answered in their own words; those go in `note` either way.
- Each answer becomes a decision linked to the question's node. Answering again
  supersedes the earlier decision.
- `revisit` says when the decision comes back: any of `profile`, `date` and `node_done`,
  or `never`. A declined suggestion without one comes back when the profile reaches the
  level where its concern gets more severe; the output line says when. Set your own
  when the user names one ("after launch", "next quarter"). One answer alone can use
  flags instead: `vi answer <id> decline --revisit audience=public`, `--revisit-date`,
  `--revisit-node`, `--no-revisit`.
- Answers given on the page are already recorded: `pending` shows them with `⇒ d-…`.

Then act on the answers: patch the nodes they change, and say briefly what changed.
