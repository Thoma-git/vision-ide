# align: the setup questions

The long conversation that gives you the user's intentions, so that later work needs few
questions. There is no fixed number: it ends when every main part and every item on the
roadmap is clear or deliberately left open, or when the user says it is enough. They can
stop and go on days later; everything is kept, and work may start on every node whose
chapter is settled.

## look-around

Not optional, and not only for new projects. Before the first round, and again before each chapter that needs it: `vi progress research`,
then `vi workflow research`. Look for what a senior engineer would know about *this* kind of
project: how good projects of this kind are built, their usual mistakes, security for this
stack, vulnerabilities published lately in its main dependencies, and the best ways to
work with coding agents now. The aim is to raise what the user **didn't think of**. Every
suggestion built on it cites its note. The world moves: look again at the date on the note.
Search at least for the kind of project, its stack's security, and working with agents; keep
each as a note (`vi workflow research` says how). End with `vi progress --end`.

Search with general terms only. Never put the project's name, private code or anything
about the user into a search.

## chapters

One chapter per topic, written at once so the user sees the whole road (`kind: chapter`).
Don't merge topics to be quick: a real project has about eight to fifteen chapters.
Usual ones, in this order; leave out what doesn't apply and add what this project needs:

1. **Project and profile:** what success looks like, for whom, what is out of scope.
2. **Users:** who they are, what they do most, what must never go wrong for them.
3. **One chapter per main part** of the system map: its purpose, what is unfinished, what
   bothers the user about it.
4. **Roadmap:** what comes first, what can wait, what is no longer wanted.
5. **Quality:** tests, security, privacy, accessibility, performance, releases, at the level
   the profile calls for.
6. **Ways of working:** see below.

`covers` names the nodes a chapter settles: your steps on them wait while it is open. Only
name nodes that truly hang on its answers, and never `protect-main`: that can start at once.

```
vi patch <<'EOF'
ops:
  - op: create
    kind: chapter
    set:
      id: exports
      title: Exports
      order: 30
      status: open
      covers: [exports]
EOF
```

**Ways of working** settles how the user and you work together. Ask what you can't see:
which AI plan they have, whether other models or tools are at hand, when they are usually
away. Then recommend, each with its reason and source:
- context: a small coordinating chat, a fresh context per node, when to compact;
- the cache: how long it lasts on their plan, and what a pause costs;
- models: which for planning, building and reviewing, and a second model for reviews if
  they have one;
- sequential or parallel, and enough settled work before a night away;
- the usage display (`vi init --usage`), needed for pausing before the limit;
- skills that fit their work, and MCP servers they are missing.

Open this chapter again when the user says their AI, plan or setup changed. A "no" is a
declined decision, and is not proposed again.

## ask

Follow `vi workflow grill`, with these differences:
- One chapter at a time, five to ten questions in a round, each with its `chapter`, a
  recommendation and its reason. Later rounds build on the answers.
- **Never ask what the repo, the documents or an earlier answer says.** Show what you
  found, and ask whether it is still true.
- Every card offers "You decide" and "Not sure yet". For *you decide*, take your
  recommendation; it is recorded. A question that is `deferred` rests: ask it again when a
  node needs it, not in the next round.
- Contradictions between plan, code and answers are the best questions. Quote both sides.

## settle

When a chapter's questions are answered, write one patch: the chapter's `summary` (what was
agreed, in the user's sense, short) and `status: covered`; the nodes it changes, without
`inferred`; new nodes for what came up. Then the next chapter.

```
vi patch <<'EOF'
ops:
  - op: update
    kind: chapter
    id: exports
    set:
      status: covered
      summary: CSV first, for bookkeepers. PDF only when someone asks for it.
EOF
```

What the user leaves open on purpose is `left-open`; when they end the setup, all the rest is.

After the last one, say what is ready to start and how much you could do alone now.
