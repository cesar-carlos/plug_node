# Contributing

Start with [AGENTS.md](AGENTS.md). Search the [implementation index](docs/implementation-index.md) by operation, symptom or filename. Run the linked test with `npm run test:root -- tests/internal/actionReadAll.test.ts`, substituting the matching path. See [test selection](docs/testing-strategy.md#select-a-test) for other suites.

## Before opening a pull request

1. Work from the current branch unless a branch change is explicitly requested.
2. Use Node.js `24.18.0` and npm `12.2.1`, then run `npm ci`.
3. Run `npm run verify`.
4. Run `npm run test:e2e` when your change affects transport, authentication, or output behavior (requires `.env`; see [tests/e2e/README.md](tests/e2e/README.md)).
5. Add a changeset with `npm run changeset` when package behavior changes.

Follow the [regression policy](docs/testing-strategy.md#regression-policy) for fixes, improvements and performance claims. Include commands, actual results and missing validation in the PR description. For protocol changes, use the [Hub contract checklist](docs/hub-contract-alignment.md#when-the-server-contract-changes).

## Documentation and rules

- Preserve the language of each document. Maintainer guides are primarily in English. The team guide and documentation indexes are in Portuguese.
- When a feature, test or section moves, update its entry in the [implementation index](docs/implementation-index.md) in the same change. Keep one searchable line per task with the source, a focused check and a link to the owning section.
- Run `npm run format:check` and `npm run verify:doc-links`. Check that each changed fragment opens the intended heading. For workflow exports run `npm run migrate:workflows:check-examples`. For rules run `npm run verify:rules` and confirm the scope in [AGENTS.md](AGENTS.md).

## Rules

- preserve dependency boundaries enforced by `npm run verify:deps` and `.dependency-cruiser.js`: shared code must not import package code, and package code consumes shared modules through `generated/shared`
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
