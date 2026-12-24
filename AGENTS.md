# Agent index

1. Start with [governance](.cursor/rules/governance.mdc) and [security](.cursor/rules/security.mdc). Skip rules already in context.
2. Search the [implementation index](docs/implementation-index.md) from the repo root. Use `rg -i 'checkpoint' docs/implementation-index.md` with the symptom, operation or filename. Use `rg '^## ' docs/implementation-index.md` to see areas.
3. Start with one matching entry and the applicable rules below. Read the linked section for docs, or the relevant source and test for code. If no entry matches, search for the symbol in `shared/`, `packages/*/nodes/` or `tests/`. Expand only for affected callers, contracts or failing checks.

## Rules by task

- Docs or rules only → [checks](CONTRIBUTING.md#documentation-and-rules).
- Code, tests or behavioral reviews → [coding](.cursor/rules/coding_standards.mdc), [testing](.cursor/rules/testing.mdc) and [TypeScript](.cursor/rules/typescript.mdc) for TS.
- Runtime or transport → [architecture](.cursor/rules/architecture.mdc). Performance or limits → [performance](.cursor/rules/performance.mdc).
- Dependencies or tooling → [stack](.cursor/rules/project_stack.mdc). File placement or packaging → [structure](.cursor/rules/project_structure.mdc).
- **Before structural or architectural changes**, read **all** [project rules](.cursor/rules/) and the [architecture overview](docs/architecture.md).

Keep this file an index. Correct stale guidance in the owning file under [`.cursor/rules/`](.cursor/rules/), the source of truth.
