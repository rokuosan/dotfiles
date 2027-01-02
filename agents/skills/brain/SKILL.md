---
name: brain
description: >-
  Read/write brain files (Obsidian vault at ~/brain/). Use for any task that persists
  durable principles — reflection, planning, or direct edits. Triggers: brain modifications,
  "add to brain". User facts, preferences, and history belong in MEMORY.md and memory/,
  not in the brain.
---

# Brain

Persistent principles across sessions. Obsidian vault at `~/brain/`.

The brain holds **principles** — durable, task-independent engineering and working principles. It is not a second memory: facts about the user, people, decisions, and history live in `MEMORY.md` and `memory/` (the source of truth for memory), and standing operating conventions live in `AGENTS.md`. When a learning is a user fact or preference, route it to memory instead of the brain.

The brain is the foundation of the entire workflow — every agent, skill, and session reads it. Low-quality or speculative content degrades everything downstream. Before adding anything, ask: "Does this genuinely improve how the system operates?" If the answer isn't a clear yes, don't write it.

## Before Writing

Read `~/brain/index.md` first. Then read the relevant entrypoint for your topic:

- `~/brain/principles.md` for principle updates

For directories without a dedicated index file yet, scan nearby files directly and edit an existing note when possible.

## Structure

```
~/brain/
├── index.md              <- root entry point, links to everything
├── principles.md         <- index for principles/
├── principles/           <- engineering and design principles
├── codebase/             <- project-specific knowledge and gotchas
└── plans/                <- feature plans
```

**Rules:**

- One topic per file. `~/brain/codebase/deploy-gotchas.md`, not a mega-file.
- Maintain existing index entrypoints: `~/brain/index.md`, `~/brain/principles.md`.
- If you introduce a new top-level category, add an index-style entrypoint for it (links only, no inlined content).
- `~/brain/index.md` is the root. Every brain file must be reachable from it.
- File names: lowercase, hyphenated. `worktree-gotchas.md`.

## Wikilinks

Format: `[[section/file-name]]`. Resolution order: same directory, then relative path, then vault root. Heading anchors (`[[file#heading]]`) are stripped during resolution.

## Writing Style

- Bullets over prose. No preamble.
- Plain markdown with `# Title`. No Obsidian frontmatter.
- Keep notes under ~50 lines. Split if longer.

## After Writing

Update `~/brain/index.md` for any files you added or removed. Also update the relevant entrypoint when applicable. Keep indexes link-only and scannable.

## Durability Test

Ask: "Would I include this in a prompt for a *different* task?"

- **Yes** -> write to `~/brain/`. It's a durable principle.
- **It's about the user, not a principle** -> write to memory (`MEMORY.md` / `memory/`) through the normal memory flow, not the brain.
- **No, it's plan-specific** -> update the plan's docs instead.
- **No, it's a skill issue** -> update the skill file directly.
- **No, it needs follow-up work** -> file a todo.

## Maintenance

- Delete outdated or subsumed notes.
- Merge overlapping notes before adding new ones.
