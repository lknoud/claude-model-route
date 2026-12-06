# Model route: save your usage limits

A Claude Code mod that judges each task before it runs and picks the model for it:

- **Easy** tasks (fix a typo, rename files, small edits, formatting, lint, comments) go to **Haiku**, the cheaper and faster model.
- **Hard** tasks (planning, architecture, design, refactoring, multi-file features, debugging) stay on your session's strongest model.
- A label under each answer says which model handled it and why, for example `⚡ Haiku · easy: small task (“typo”)` or `🧠 Opus 5.5 · hard: mentions “plan”`. The status line shows the last route.

## Install

At the prompt of a terminal session:

```
/plugin install model-route --marketplace lknoud/claude-model-route
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```
claude plugin install model-route --marketplace lknoud/claude-model-route
```

This repository is private: installing it needs read access to it on GitHub and a git credential for github.com on your machine (an SSH key, or `gh auth login` then `gh auth setup-git`).

## Turning it on and off

| Command | What it does |
| --- | --- |
| `/model-route on` | Route easy tasks to Haiku (the default) |
| `/model-route off` | Every task uses the session's model |
| `/model-route` | Shows whether routing is on |

The setting is kept across sessions.

## How it judges

1. The wording first: clear easy words (typo, rename, format, lint, small edit, one-line…) or hard words (plan, architecture, refactor, implement, feature, multi-file, debug…), and very long requests count as hard.
2. When the wording doesn't settle it, a quick yes/no question to Haiku decides; if that fails, the task stays on the strongest model.
3. Short follow-ups such as "yes, go ahead" keep the previous task's route, so a hard task isn't handed to Haiku halfway through.

## Good to know

- Past about 120k tokens of conversation, easy tasks stay on the strong model: Haiku's context window is smaller.
- Moving one task to Haiku can't reuse the strong model's prompt cache, so Haiku re-reads the conversation for that task. It is still much cheaper per token, and saves most early in a conversation.
- Only your own tasks in the main conversation are routed; subagents keep their usual models.
