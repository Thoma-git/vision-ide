# init: the profile, the vision and the first graphs

A new project gets its profile, a short vision and a rough first shape of both graphs,
in one or two short rounds. Keep it light: the user came to build something, not to fill
in forms. Everything later is calibrated by the profile (how many nodes, which concerns,
how much ceremony), so the profile is the part to get right.

If the repo already has code, read before you ask: the README, the manifests
(`package.json`, `pyproject.toml`, …), the CI files and the top-level folders. Recommend
from what you find, and ask only about the rest.

## understand

Only when you don't yet know what is being built (the user's first message often says).
Greet the user on the page and ask, in one `vi say`, at most four numbered questions:
what they are building, for whom, why, and how long it should live. These questions get
no records: the answers feed the profile.

## profile

Draft the whole profile from what you know, and post it as one round: one line per
dimension, with your value and the clue it comes from. "Yes" accepts all of it.

| Dimension | Values |
|---|---|
| `ambition` | `throwaway`, `prototype`, `personal-tool`, `product`, `production` |
| `lifespan` | `days`, `months`, `years` |
| `audience` | `me`, `team`, `public` |
| `data_sensitivity` | `none`, `personal`, `regulated` (payments, health, …) |
| `team_size`, `parallel_agents` | people; agents working at the same time |
| `platforms`, `stack` | e.g. `[web]`, `[typescript, react]`: what the user said, or what the repo uses. Add `llm` to `stack` when the product itself calls a language model: the LLM-safety concerns go by it |
| `taste`, `constraints` | what the user cares about ("premium animations", "ship fast"); budget, hosting, deadlines |

- Ambition, lifespan, audience and data sensitivity matter most. Recommend a value for
  each, even from thin clues, and name the clue. Leave the other dimensions out rather
  than guess.
- Calibrate to what was said, not to what would be impressive. A weekend widget for a
  blog is `throwaway`, `days`, `data_sensitivity: none`: its audience is `public`, but
  nothing in it needs protecting.
- Add the vision in two or three sentences: what, for whom, why, and what is out of
  scope.

When the user confirms or corrects it, write it with one patch. The body is the vision:
a few short paragraphs (what, for whom, why, what success looks like, what's out of
scope), at most about 40 lines.

```
vi patch <<'EOF'
ops:
  - op: create
    kind: profile
    set:
      ambition: throwaway
      lifespan: days
      audience: public
      data_sensitivity: none
      platforms: [web]
    body: |
      A tip calculator for the sidebar of my blog, built this weekend for fun.
      Out of scope: accounts, saving anything, other currencies.
EOF
```

## first-graphs

Sketch both graphs at the size the profile calls for, with one patch:

- **System map:** the main parts at `level: container` (a web app, an API, a database,
  an auth provider, payments). One or two for a widget, four to eight for a SaaS. Add
  `uses` and `reads-writes` edges where they are obvious. In a repo with code, follow its
  real parts and mark them `inferred: true`, so the user confirms them.
- **Work graph:** the main stretches of work, most of them `fog` (a title only), with
  `depends-on` edges where the order is real. Two to four nodes for a throwaway, five to
  ten for a product. Project setup usually comes first. A product with a UI usually needs
  a design sheet or wireframes early.
- Specify only what the user has already decided; nothing is `ready` yet.

Then show it in one short `vi say`: both graphs as an outline, and the next step you
suggest (usually breaking down the first work node). Mention that the user can rename,
move or drop nodes on the page, or just tell you. The concern check comes next: its round
can go in the same message.
