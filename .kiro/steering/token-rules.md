---
inclusion: always
---

# Token rules

These rules keep AI cost low. They cover Lich's own AI use: revivals, the Power and its agents. They do not cover the model the team builds Lich with.

- No AI when plain code can do the job. Replaying a soul costs zero tokens.
- Keep context small. Give the agent the dead package's source, the spec and the shortest failing examples. Never give it the whole user repo or raw call logs.
- Tools return short summaries, not full logs.
- Load on demand: steering with `fileMatch`, skills by keyword.
- Use a cheap model to read and plan, and a strong model only for the fix.
- Each revival has a credit cap. The proof report shows the credits used.
- Hooks are command hooks (scripts), never prompts.
- Batch network calls: one OSV batch per scan.
- Cache npm data.
- Skip work when nothing changed.
