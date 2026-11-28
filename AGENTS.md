# AGENTS.md

Guidance for any AI coding tool working in this repo.

## Read first

- `.kiro/steering/` holds the project rules. Read every file there before you change anything:
  - `product.md`: what Lich is, its words and its users
  - `tech.md`: the stack and its rules
  - `structure.md`: the monorepo layout and package dependencies
  - `proof-rules.md`: rules that keep the proof honest
  - `token-rules.md`: rules that keep AI cost low
  - `ui.md`: rules for `apps/web/`
- `.kiro/specs/*/tasks.md` holds the tasks. All work comes from one of them.

## Rules for every change

- Work from a spec task.
- One branch per spec, named `p1/<spec>` or `p2/<spec>`. Commit and push after each top-level task; one PR per spec.
- `p1/` is Pratham (Pratham2994), `p2/` is Varnika (VarnikaBajpai4).
- Branch from the latest `origin/main`. Merge `main` into the branch before opening the pull request.
- Tick the task in `tasks.md` in the same pull request.
- Squash merge after CI passes.
- Specs change only through the spec process. Never edit a spec to fit the code.
- Any change to `packages/core` needs a review from the other team member.
- Run typecheck, lint, tests and build before calling a task done.
- Never edit souls, recorded fixtures, the checker or its tests to make a check pass.

## Public repo

- This repo is public.
- Write specs, steering, code and commit messages in your own words.
- Never copy local file paths, tool names or the team's private notes into the repo.

## Commits

- One short imperative subject, under about 60 characters.
- At most two short sentences of body.
- No AI credit lines or co-author trailers.
- Never commit secrets or `.env` files.
- Never force-push or rewrite pushed history.

## Writing

- British English.
- Plain, short sentences in docs, comments and UI text.
- No em dashes.
