# Contributing

Thanks for contributing to the Plug Database workspace.

## Before opening a pull request

1. Work from the current branch unless a branch change is explicitly requested.
2. Use Node.js `24.18.0` and npm `12.2.1`, then run `npm ci`.
3. Run `npm run verify`.
4. Run `npm run test:e2e` when your change affects transport, authentication, or output behavior (requires `.env`; see [tests/e2e/README.md](tests/e2e/README.md)).
5. Add a changeset with `npm run changeset` when package behavior changes.

Read the project rules indexed by [AGENTS.md](AGENTS.md) before changing architecture. Follow the [regression policy](docs/testing-strategy.md#regression-policy): every bug fix includes an automated regression test, improvements need behavioral evidence, and performance claims need reproducible before/after measurements. Include commands, actual results and any missing validation in the PR description. Manual checks and skipped E2E tests do not replace automated regression coverage. For documentation changes, run `npm run format:check` and `npm run verify:doc-links`. Check exported workflows with `npm run migrate:workflows:check-examples`. For rule changes, also run `npm run verify:rules`.

Hub contract notes for maintainers: [docs/hub-contract-alignment.md](docs/hub-contract-alignment.md).

## Scope checklist

- package: `n8n-nodes-plug-database`
- shared core
- docs
- CI / tooling

## Rules

- preserve dependency boundaries enforced by `npm run verify:deps` and `.dependency-cruiser.js`: shared code must not import package code, and package code consumes shared modules through `generated/shared`
- preserve the language of each existing document: maintainer documentation is primarily English, while the team guide and documentation index are Portuguese
- do not commit `dist/`, `generated/`, `.env`, credential material, or contents of `tmp/` (local scratch / e2e log captures)
- keep runtime dependencies scoped to the package features that require them
- preserve the [credential selection rules](docs/ux-decisions.md#credential-model) and existing workflow defaults

## Release-related changes

Use GitHub Actions as the official publish path. Do not publish packages manually from a local machine for the verified package flow.

## Branch policy

- `main` is the only permanent branch in this repository.
- `changeset-release/main` is created temporarily by the Changesets release workflow and removed automatically after publish.
- Do not create long-lived feature branches in this repository unless a maintainer explicitly requests one for a coordinated change.
- Merged pull request branches are deleted automatically by GitHub and by the weekly branch cleanup workflow.
