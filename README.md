# Lich

Lich gives dead npm packages a second life. A package is dead when nobody maintains it and that causes a real problem, such as a security advisory with no fixed version. For each dead package in a Node.js project, Lich offers to remove it, replace it or revive it with a fixed copy. Every fix comes with a proof report that shows the project still behaves the same.

## Prerequisites

Node.js 22.12 or later. The `.nvmrc` file sets the Node version for `nvm`.

## Install

```sh
npm ci
```

## Scripts

- `npm run typecheck`: check the types of every workspace.
- `npm run lint`: lint every file.
- `npm test`: run every workspace's tests once.
- `npm run build`: compile every workspace to `dist/`.

## Layout

See `.kiro/steering/structure.md` for what each folder holds.

## Licence

MIT. See `LICENSE`.
