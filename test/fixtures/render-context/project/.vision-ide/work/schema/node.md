---
id: schema
title: Database schema
graph: work
status: done
summary: Tables for recipes, ingredients and steps, with migrations.
type: task
mode: afk
touches: [db]
done_when:
  - A fresh database migrates to the latest schema
  - {cmd: npm run db:check}
decisions: [d-20261201-a1b2]
---
