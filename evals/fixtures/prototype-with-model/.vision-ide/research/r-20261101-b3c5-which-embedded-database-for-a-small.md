---
id: r-20261101-b3c5
question: Which embedded database for a small Node API?
created: 2026-11-01T09:00:00Z
recheck_after: 2027-06-30
sources:
  - {url: https://www.sqlite.org/whentouse.html, title: Appropriate Uses For SQLite, accessed: 2026-11-01}
  - {url: https://github.com/WiseLibs/better-sqlite3, title: better-sqlite3, accessed: 2026-11-01}
nodes: [db]
---

SQLite through better-sqlite3: one file, no server, synchronous and fast for one process.
A hosted Postgres only pays off with several servers or many writers.
