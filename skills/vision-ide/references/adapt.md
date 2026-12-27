# adapt: changing how work is done

A node type is a template of steps (`vi stage <node>` shows a node's own). The shipped ones are
a start; the project's own files replace them. The user can edit them by hand in the
**Workflows** tab, or tell you.

## propose

Look for something better before you agree with everything: `vi workflow research` for how
people work well with agents now. Useful ideas: a review by a second model, a test written
before the code, a step where the user only looks at a screenshot, a cheaper model for simple
steps.

Then show before and after in one `vi say`, and what it changes for the user's own time:

```
vi say <<'EOF'
**Implementation**, with a second pair of eyes before yours:
before: Grill 👤 → Plan 🤖 → Build 🤖 → Test 🤖
after: Grill 👤 → Plan 🤖 → Build 🤖 → Test 🤖 → **Cross-check 🤖** (another model reads the changes; back to Build if it finds something)
It uses some more of your limit per node, and none of your time. Shall I?
EOF
```

- Keep the first human step: what gets built is the user's decision.
- A branch keeps its human review; no change of a workflow may remove it.
- For one node, change only that node (`stages` on it). For all of a type, the type.

## save

With their yes, one patch with `kind: node-type` holding the whole type
(`references/data-model.md`), or `stages` on the node. Keep the ids of steps that stay: nodes
that stand there keep their place. It counts for steps that haven't started. When a node stands
at a step you remove, set its `stage` in the same patch.

When a step's instructions outgrow a few sentences, make them a skill: with the
`skill-creator` skill if it is installed, else a short SKILL.md in the project's
`.claude/skills/`. Then name it in the step's `skill`. A step may also use a skill the user
has already. Suggest installing one only from a source you looked at, and ask first.
