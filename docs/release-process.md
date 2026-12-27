# Release Process

## Official flow

The official publish path is GitHub Actions.

1. Implement the change.
2. Run `npm run verify`.
3. Run `npm run pack:check`.
4. Add a changeset when package behavior changes.
5. Merge to `main`.
6. The `Release` workflow creates or updates the version PR.
7. Merge the version PR to publish packages to npm.
8. The `Release` workflow publishes packages, verifies the npm version, creates the package tag, and deletes the stale `changeset-release/main` branch.
9. The `Release` workflow dispatches `Scan Public Package` when npm's `gitHead` matches the checked-out release commit, including a retry after registry propagation. The scan can also run manually or from a package tag fallback.

After Changesets reports success, the workflow checks `latest` up to 31 times at ten-second intervals. If publication is still pending, confirm the version and `gitHead` on npm before retrying the failed job. Only the matching commit pushes the package tag without force. Later maintenance commits leave the existing tag alone.

## Version PR validation

The version PR is created by `changesets/action` with the default GitHub token. GitHub may not trigger pull request checks for commits created by that token, so the version PR can appear without checks even when the `main` branch is green. The CI workflow includes `changeset-release/main` for direct branch validation when GitHub emits a push event, but local validation remains the reliable fallback. After npm publish succeeds, the `Release` workflow removes `changeset-release/main` automatically; the branch is recreated the next time a version PR is opened.

When the `Release` workflow opens or updates a version PR, it also runs `npm run verify` and `npm run pack:check` directly on `changeset-release/main`. On success it attaches completed Check Runs named `verify`, `socket-protocol (test:socket:core)`, and `socket-protocol (test:socket:trigger)` to the version-PR commit so branch protection can merge without `--admin`.

Before merging the version PR:

1. Confirm the latest `main` `CI` and `Release` workflow runs are successful.
2. Confirm the Release workflow attached the three required Check Runs (or run `npm run verify` / `npm run pack:check` locally as fallback).
3. Confirm the version bump and changelog match `npm run changeset:status`.
4. For any credential or published-node hard break, confirm the version PR is cutting the next major release for `n8n-nodes-plug-database`.

## Branch hygiene

Repository policy keeps `main` as the only permanent branch:

- GitHub deletes the head branch automatically when a pull request is merged (`delete_branch_on_merge`).
- The `Release` workflow closes any open version PR and deletes `changeset-release/main` after a successful npm publish.
- The weekly `Branch Cleanup` workflow removes merged remote branches older than seven days, except `main` and `changeset-release/main`.
- A repository ruleset blocks creation of new branches outside `main` and `changeset-release/main`.

## Packages

- `n8n-nodes-plug-database`
  - canonical REST + Socket package

## Changelogs

- `packages/n8n-nodes-plug-database/CHANGELOG.md` is canonical for published package versions (generated/updated by Changesets).
- Root `CHANGELOG.md` is a workspace summary; after each release, fold matching `[Unreleased]` bullets into a dated `## [x.y.z]` section that mirrors the package release.

## Notes

- Use npm `12.2.1` for install, verification and release. CI installs the exact version before `npm ci`; the previous floating npm upgrade and native `--no-save` repairs are removed.
- When the system npm cannot be upgraded without administrator rights, use `npx --yes npm@12.2.1 run verify` and the same launcher for other workspace commands. No administrator access is needed for this isolated execution.
- `npm run verify:toolchain` checks TypeScript `7.0.2` for compilation and the `6.0.2` API compatibility package for analysis. The root override pins only `@typescript/old`, the compatibility wrapper's dependency, so a floating patch cannot silently change the compiler API.
- CLI `0.54.6` and ESLint `10.14.0` are validated with a narrow self-hosted profile: runtime dependencies must be reviewed and exactly pinned, while protocol errors are normalized at node entry points. All other upstream lint checks remain enabled. See the documented exceptions in the package ESLint config.
- Dependency updates must retain the TypeScript compiler/API aliases and the Zod 3 host peer until their consumers support newer APIs. Use the audit report to distinguish host/tooling findings from the package runtime; do not apply forced major-version replacements to silence advisories.
- The legacy root `ignore@5.3.2` peer bridge was removed with CLI 0.54.6. Dependency-cruiser resolves its own version 7.
- Build before running the tarball installation checks. The [testing strategy](./testing-strategy.md) describes the host and native runtime profiles.
- npm 12 install-script approvals are explicit in the root manifest. Chromium and the resolver are approved; the CLI plugin's pnpm-only preinstall is denied because it does not build any required runtime artifact. Unreviewed optional SDK native scripts are not executed by this migration.

- `n8n-nodes-plug-database` is the n8n verification candidate
- trusted publishing on npm should point to `publish.yml`
- provenance is generated by the GitHub Actions release workflow
- the final verification check should run on Node `24.18.0`
- the scanner target is `n8n-nodes-plug-database`
- package publication is delegated to `changeset publish`, not raw `npm publish`, so repeated pushes do not try to overwrite an existing npm version
- `Scan Public Package` is triggered by a `package-published` repository dispatch after npm version verification; `n8n-nodes-plug-database@*` tags remain a fallback
- Dependabot opens weekly pull requests for GitHub Actions updates

## Public scanner and self-hosted runtime

The [3.9.8 reference](../scripts/scan-baseline-3.9.8.json) records 3 source and
26 package findings from `@n8n/scan-community-package@1.9.0`. Its npm provenance
points to [281166e](https://github.com/cesar-carlos/plug_node/commit/281166ed108003e3e8a8d85e477f6235353ae3b5).
[Public run #53](https://github.com/cesar-carlos/plug_node/actions/runs/52128361281)
failed the strict scan with these 29 findings. The self-hosted checks now
block the return of the four findings removed since 3.9.5.

- `npm run scan:regression` builds a clean package, checks the pack list and
  scans the local source and publishable files. The CI verify job fails for
  additions or invalid evidence. The local scanner skips npm provenance and
  the attested GitHub checkout. Only this scanner process uses npm 11.6.2
  because scanner 1.9.0 requires the array form of `npm pack --dry-run --json`.
- `npm run scan:public` scans the exact workspace version on npm and keeps
  the strict scanner exit status. Known violations still return exit 2.
- The [public workflow](../.github/workflows/scan-public.yml) runs
  `npm run scan:public -- --regression` for the package-published payload,
  package tag or an optional exact manual version. Both public modes check
  the attested repository and commit against npm's `gitHead`. The workflow
  warns when all violations match the reference, fails on any addition
  or invalid evidence and passes without that warning for a clean scan.
  It annotates the comparison and keeps the raw ESLint output in the log.
- Inspect `report.json` and `comparison.json` in the printed directory under
  `tmp/e2e-logs/` or the `scanner-local` and `scanner-public` Actions artifacts.
  A missing report, scanner error, wrong release or inconsistent summary
  fails validation. The comparison records the original scanner `exitCode`
  separately from the command's `resultCode`. Scanner warnings remain
  separate from ESLint errors.

The [comparison](../scripts/scan-regression.mjs) matches one occurrence at a
time by origin, relative file path, rule and exact message. It normalizes
path separators and ignores ordering, line and column changes. A removal
cannot offset an addition. The reference stays fixed until an explicit
review, so a previously removed finding that returns within its 3.9.8
count is outside this comparison's scope.

To verify the reference independently, run
`npx --yes @n8n/scan-community-package@1.9.0 n8n-nodes-plug-database@3.9.8 --output report.json`
from a scratch directory. Expect exit 2. Compare the JSON with the reference's
`report` using the same matching rules. The SHA-256 pin covers the UTF-8
`JSON.stringify` of the parsed reference including the tool version. Review
the diff, provenance and [controls](../tests/internal/scanRegression.test.ts)
before changing that pin. CI never rewrites the reference.

Review the reported rule before changing behavior.

- The self-hosted package uses native libraries and Socket.IO. Check the
  [dependency policy](../scripts/runtime-dependency-policy.mjs) and run
  `npm run pack:check` to test installed nodes, credentials, retries, JWT decoding, image and PDF support.
- [Image tools](../shared/tools/image.ts) own the native Sharp pipeline for
  image operations and barcode preprocessing. Check [QR decoding and rotation](../tests/internal/plugToolsBarcode.test.ts)
  when changing that pipeline. [JWT Decode](../shared/tools/security.ts)
  uses native decoding for display only. Its [tests](../tests/public/securityTools.test.ts)
  cover malformed input and the errors workflows receive.
- Keep [host settings](../shared/utils/plugSettings.ts) scoped to named Plug
  options. Use n8n sleep for simple delays. [Socket timers](../shared/utils/timers.ts)
  need synchronous callbacks, cancellation and explicit control over which
  background checks keep Node running. Node lets `clearTimeout` cancel both
  kinds of timer handles. Keep [interval cancellation and deadline ordering](../tests/internal/timers.test.ts)
  covered together when changing the timer lifecycle.
- [Source discovery](../shared/contracts/sqlOperation/source.ts) selects only
  the shared fields from the strict [schema inspection contract](../shared/contracts/sqlOperation/schema.ts).
  Keep the two requests distinct and check both [identity and field limits](../tests/internal/sqlExtensions.test.ts).
  The runtime still requires the pinned Zod 4 alias.
- [SQL operation results](../shared/contracts/sqlOperation/params.ts) share only
  `operationId` and `fingerprint` with requests. [Action I/O receipts](../shared/contracts/actionIo/execution.ts)
  reuse only `execution_id`, `message_id` and `sequence`. Keep credentials and
  request context out of these strict results. The [SQL client](../shared/contracts/sqlOperation/client.ts)
  and [Action I/O response guard](../shared/contracts/actionIo/results.ts) select
  the schema by method and check correlation before accepting the response.
- Keep the PDF executable check before fallback launch. Playwright prepares
  temporary profile and artifact directories even for missing executables.
- Keep `require-node-api-error` enabled for every file under `nodes/`. Socket
  adapters distinguish timeouts, connection failures and server rejections.
  Only the capability probe can choose relay fallback. Keep the original error
  until retry and dispatch decisions are complete. Execution nodes convert
  failures for n8n at the [node boundary](../shared/n8n/nodeExecutionError.ts).
- The separate Plug Agent credential needs an authenticated Hub and an
  operation scope. Use Validate Run for the selected action. A standalone
  credential test cannot establish that access.

Report strict scanner failures separately from self-hosted validation.
A passing regression check does not establish n8n Cloud compatibility.

## Optional staging smoke

When the staging agent is available, choose **Actions → Staging Smoke → Run workflow** and select the branch or tag to test. This manual workflow uses the GitHub staging environment. CI and npm publication run independently of the live Hub and agent. See [Testing strategy](./testing-strategy.md) for the required credentials and probes.
