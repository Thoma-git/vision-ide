---
id: recipe-form
title: Recipe form
graph: work
status: ready
summary: Build the recipe editor's form, with checks on every field and a photo upload.
type: task
mode: afk
tags: [ux]
edges:
  - {to: recipe-list, kind: informs}
touches: [recipe-editor, api]
done_when:
  - A recipe with a title, 2 ingredients and 3 steps saves and shows on its page
  - Empty or too long fields show a message next to the field
  - {cmd: npm test}
decisions: [d-20261205-g7h8]
---

Fields: title (required, at most 120 characters), ingredients (a list: amount, unit,
name), steps (a list of text), one photo (optional, JPEG or PNG, at most 5 MB).

The same form adds and edits: editing loads the recipe first. Save sends the whole recipe
to the API; the server checks it again.
