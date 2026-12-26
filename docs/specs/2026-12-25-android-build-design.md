# Android engine target (`android-arm64`) design

Date: 2026-12-25
Status: Approved for planning

## Goal

Add a native Android ARM64 engine target to the release pipeline so Impeccable
can install and run natively on Android hosts, including Termux, without using a
Linux musl binary.

## Decisions

- **Target:** `android-arm64`, Rust triple `aarch64-linux-android`.
- **ABI:** ARM64 only (`arm64-v8a`). Android x86_64 emulators are unsupported.
- **Minimum Android:** API 28 (Android 9), matching the existing `cross` Android
  image (NDK r25b).
- **Build method:** `cross` in both engine release workflows, reusing the
  existing cross-compile setup already used for `linux-arm64`.
- **Release policy:** mandatory first-class target starting with the next engine
  version (`0.1.57+`). Engine versions up to `0.1.56` stay five-target releases.
- **Linking:** dynamic Bionic linking against `/system/bin/linker64`.
- **Runtime scope:** engine parity for local verbs (context, file/text detect,
  hooks, skills, account, concept-seed). Browser-backed verbs (`detect <url>`,
  `shot`, live) keep requiring a desktop Chrome/Chromium binary; no Android
  Chrome/CDP driver is added.
- **Versioning:** this feature branch does not bump `ENGINE_VERSION`,
  `Cargo.toml`, or skill/CLI manifest versions.

## Compatibility with the current pinned engine

`ENGINE_VERSION` is `0.1.56` and its immutable release has five assets and five
npm packages. Adding Android immediately to every gate would break main CI and
block releases before the next engine cut.

Introduce a version-aware target list in `scripts/fetch-engine.mjs`:

- `LEGACY_ENGINE_TARGETS`: the existing five targets.
- `ENGINE_TARGETS`: the six targets, including `android-arm64`.
- `engineTargetsForVersion(version)`: returns the five legacy targets for
  versions `< 0.1.57`, and all six targets for versions `>= 0.1.57`.
- All release, publish, checksum, lockfile, and readiness checks use
  `engineTargetsForVersion(version)` for the engine version being handled.
- Build discovery and future-oriented lists use `ENGINE_TARGETS`.

The boundary `0.1.57` is explicit and covered by tests, so package `0.1.57` and
later require Android while `0.1.56` remains valid.

## Upstream contribution constraints

The work lives on the `GeneralKaos666/impeccable` fork branch
`feat/android-arm64` until upstream maintainers approve it. These rules from
`AGENTS.md`, `CLAUDE.md`, `docs/DEVELOP.md`, and the PR template bind the
implementation:

- **Issue-first:** the repository is issue-first for everyone except
  `pbakaus`, `abdulwahabone`, and pre-approved `mvanhorn`. No upstream PR is
  opened without a linked issue where a maintainer approved or requested it.
  No existing upstream issue approves an Android engine build target.
- **No AI-created upstream issues or PRs:** the agent is not operating under
  `pbakaus` or `abdulwahabone` instructions, so it must not create upstream
  issues or PRs. If explicitly asked to prepare an upstream PR without that
  approval, do not use GitHub; add `AI_PR_NOTICE.txt` with the exact text from
  `AGENTS.md` instead.
- **Disclosure:** every commit, PR description, comment, and issue text names
  AI assistance.
- **No manifest bumps or changelog:** do not change `ENGINE_VERSION`,
  `Cargo.toml` / `Cargo.lock` versions, `package.json` version,
  `.claude-plugin/*` versions, `extension/manifest.json`, or
  `site/pages/changelog.astro`. The `package.json` optionalDependency pin is a
  dependency addition at the existing `ENGINE_VERSION`, not a version bump.
  Only a release PR changes manifest versions.
- **Source-first generated output:** edit `skill/scripts/impeccable` and source
  docs only. Do not regenerate or commit root harness skill directories,
  `plugin/`, or provider copies; `bun run build` validates without syncing
  them. Release branches handle generated-output sync.
- **Prose and docs:** any README or user-facing copy follows `docs/STYLE.md`
  and must pass the build's prose validation. Update `docs/ENGINE.md` and
  contributor docs only where platform targets/release order actually change.
- **Repository test obligations:** run `bun run build`; run focused Rust tests
  and `bun run test:rust-changed` for `crates/` edits; run
  `bun run test:core` (includes workflow/release/shim/launcher tests) and the
  oracle with the local engine binary. Full `bun run test` runs in CI/locally
  where the browser harness is available. This change touches no live-mode JS
  and does not bump `ENGINE_VERSION`, so `test:live-e2e` is not triggered.
- **User-facing handoff:** because Android install support is user-facing, the
  merge waits for the maintainer to try it. Before that, provide a short
  walkthrough recording (under 2 minutes) and one clean local try command using
  `IMPECCABLE_CREDENTIAL_STORE=file` with a scratch `IMPECCABLE_HOME`; never
  `git pull` in a shared `main` checkout.
- **Private-repo coordination:** the production Pro/pristine `android-arm64`
  build and website/account checks are maintainer-owned changes outside this
  repository. The issue/PR must say the next engine release cannot pass its
  Pro-rules gate until that work lands.

## Components

### Target registry and packages

- `scripts/fetch-engine.mjs`
  - Add `android-arm64` to `ENGINE_TARGETS`; keep `LEGACY_ENGINE_TARGETS`.
  - Add `engineTargetsForVersion(version)` with stable semver comparison.
  - Existing `currentTarget()` already yields `android-arm64` when
    `process.platform === "android"` and `process.arch === "arm64"`.
- `cli/platform-packages/android-arm64/package.json`
  - Name `@impeccable/cli-android-arm64`.
  - `"os": ["android"]`, `"cpu": ["arm64"]`.
  - `"files": ["bin/", "LICENSE"]`.
  - `"bin": { "impeccable-android-arm64": "bin/impeccable" }`.
- `package.json`
  - Add `@impeccable/cli-android-arm64` to `optionalDependencies` at the current
    `ENGINE_VERSION` pin (`0.1.56`), like the other targets.
- `bun.lock`
  - Add the optional-dependency pin for Android in the workspace entry.
  - No fabricated integrity/package entry is committed for an unpublished
    package; Bun accepts a missing optional package under
    `--frozen-lockfile --omit=optional`.
- `scripts/build.js`
  - Already loops `ENGINE_TARGETS` for binary staging; verify Android is staged
    when `IMPECCABLE_BUNDLE_ENGINE=1` and available.

### Install and runtime paths

- `skill/scripts/impeccable`
  - After mapping `Linux` to `os=linux`, detect Android using shell builtins only
    to avoid adding a subprocess to the hot path:
    - `ANDROID_ROOT` and `ANDROID_DATA` are non-empty;
    - `"$ANDROID_ROOT/bin/linker64"` is executable.
  - Set `os=android`; the existing architecture mapping yields `arch=arm64`.
  - This resolves sibling binaries, cache paths, assets
    (`impeccable-android-arm64`), and checksum manifest lookup through the
    existing launcher logic.
- `crates/skills/src/engine_binary.rs`
  - Add Android to `platform_tag()`.
  - Refactor OS/arch mapping into a pure function so Android mapping can be
    tested on non-Android hosts.
- `cli/bin/cli.js`
  - No target-detection change expected: `process.platform === "android"` and
    `process.arch === "arm64"` already produce `TARGET=android-arm64` and
    `PLATFORM_PKG=@impeccable/cli-android-arm64`.
  - Confirm no `.exe` suffix and that cache/download paths use the Android asset.
- `crates/account/src/pro/mod.rs`
  - `target()` already maps `std::env::consts::OS == "android"` and
    `ARCH == "aarch64"` to `android-arm64`; add deterministic mapping coverage.

### Release workflows and scripts

- `.github/workflows/release-engine.yml` and `.github/workflows/release.yml`
  - Add matrix entry:
    `{ target: aarch64-linux-android, short: android-arm64, cross: true }`.
  - Add an Android ELF verification step before artifact upload:
    - ELF64, little-endian, AArch64;
    - PIE (`DYN`);
    - program interpreter `/system/bin/linker64`.
  - Existing non-cross engine-probe smoke remains skipped for cross targets.
- `scripts/check-engine-release.mjs`
  - Check targets returned by `engineTargetsForVersion(version)`.
  - Record checksums for all targets applicable to the version.
  - Report six-target readiness from `0.1.57` onward; keep `0.1.56` valid.
- `scripts/publish-platform-packages.mjs`
  - Publish targets from `engineTargetsForVersion(version)`.
  - Validate `package.json` pins for those targets and require the Android
    template/package when version >= `0.1.57`.
  - Tar mode repair already applies to all non-Windows targets, including
    Android (`bin/impeccable` stays `0755`).
- `scripts/release-publish-engine.mjs` and `scripts/release.mjs`
  - Iterate version-appropriate targets; update five-target wording and release
    messages to use the target count dynamically.
- `scripts/release-publish-skill.mjs`
  - `checkRecorded` requires `engineTargetsForVersion(engine).length` lines
    instead of literal five; error text stays explicit.
- `scripts/release-gates.mjs` and `scripts/release-finish.mjs`
  - Validate and rewrite lock entries for targets applicable to the engine
    version.
  - Allow first-time addition of a missing `@impeccable/cli-*` target entry
    when its name is in `engineTargetsForVersion(engine)` and the new entry has
    the expected schema, version, and published SRI integrity.
  - Reject any other lockfile change.
  - Ensure the packaged npm shim built during release includes the Android
    optional dependency pin, and record the Android package integrity in
    `bun.lock` after npm publish.
- `scripts/check-pro-rules.mjs`
  - Check targets from `engineTargetsForVersion(version)` against the Pro
    readiness endpoint. For `0.1.57+`, a missing `android-arm64` fails closed.
- `scripts/release-promote.mjs`
  - Update hardcoded target-count wording and use the version-aware target set.

### Documentation

Update target counts and Android release notes in:

- `docs/ENGINE.md`
- `CLAUDE.md` (release steps, target counts, bundled engine notes)
- workflow comments and dry-run summaries that say five targets
- `README.npm.md` and/or `README.md` only where supported platform/install
  requirements are stated

### External dependency (outside this repo)

`check-pro-rules.mjs` requires production Pro rules for every applicable target.
Once `0.1.57+` requires `android-arm64`, the private Pro/pristine pipeline must
publish `android-arm64` production rules before the release gate can pass. This
repository cannot satisfy that step; the gate must keep failing closed with the
missing target named plainly.

## Failure handling

- Android build or ELF check failure blocks the engine release before
  publication.
- Missing manifest checksum, sidecar mismatch, empty download, unwritable cache,
  or missing executable bit preserves existing fail-closed behavior.
- Android hosts never fall back to `linux-arm64` or another Linux asset.
- Unsupported Android ABIs (for example `android-x64`) resolve to
  `android-x64`, find no package/manifest entry, and fail with the existing
  unsupported/unverified message.
- `IMPECCABLE_BIN` remains the explicit override on any platform.
- Browser-backed verbs keep the existing missing-browser failure on Android.

## Testing

### Node/Bun and workflow tests

- Target registry tests: `ENGINE_TARGETS` includes Android;
  `engineTargetsForVersion` returns five for `0.1.56` and six for `0.1.57+`;
  asset names/URLs and `android-arm64` binary naming are correct.
- Release script tests:
  - layout, sidecars, npm publishing, checksum recording for six targets;
  - `0.1.56` gates still accept five targets;
  - `0.1.57` gates report missing Android asset/sidecar/manifest/npm package;
  - first Android release adds a lock entry while arbitrary additions fail;
  - shim package includes Android optional dependency;
  - release workflow matrix and ELF gate assertions.
- Platform package tests: Android template schema, `os`/`cpu`, bin mapping, and
  packed tarball `bin/impeccable` mode `0755`.
- Launcher tests: simulated Android environment with a fake
  `$ANDROID_ROOT/bin/linker64` selects `android-arm64`; verified download/cache;
  checksum refusal; no Linux fallback for unsupported Android arch.
- npm shim tests: posed `process.platform=android` and `process.arch=arm64`
  selects `@impeccable/cli-android-arm64`, asset `impeccable-android-arm64`, no
  `.exe`; download verification paths preserved.
- Pro rules tests: five targets accepted for `0.1.56`; missing Android rejected
  for `0.1.57`.

### Rust tests

- `impeccable-skills` pure platform mapping covers Android/AArch64 and asserts
  asset names and paths.
- `impeccable-account` target mapping covers Android/AArch64 deterministically.
- Run focused crate tests plus native Android compile verification.

### Real-device validation on Termux

- Build the native engine for `aarch64-linux-android` from the checkout.
- Confirm `engine-probe` prints `impeccable-engine <ENGINE_VERSION>`.
- Verify `readelf` output matches the CI ELF gate (ELF64/AArch64/DYN/linker64).
- Run local smoke verbs against the native binary.
- Stage the binary under `skill/scripts/bin/android-arm64/impeccable` and verify
  the shell launcher selects it on this Android host.
- Verify the npm shim resolves target `android-arm64` and names
  `impeccable-android-arm64` when no package cache is present.
- Run focused Node/Bun and Rust tests.

## Rollout

1. Keep the work on the fork branch. A human opens or finds an upstream issue
   and gets maintainer approval before any upstream PR; the PR follows the
   repository template, discloses AI assistance, and lists validation.
2. Land target plumbing while version-aware gates keep `0.1.56` CI green.
3. Add `android-arm64` support to the private Pro/pristine production pipeline
   (maintainer-owned).
4. Cut the next engine version (`0.1.57+`): build Android via `cross`, verify the
   ELF, publish release asset, checksum sidecar, npm platform package, and
   six-line `engine-checksums.txt`.
5. Release the skill/CLI through existing gates.
6. Android hosts install `@impeccable/cli-android-arm64` or download the verified
   release asset.

## Acceptance criteria

- Both engine release workflows build `aarch64-linux-android` and reject a
  malformed/non-Android ELF before upload.
- A `0.1.57+` engine release cannot pass readiness gates without
  `impeccable-android-arm64`, its `.sha256`, six checksum lines, and
  `@impeccable/cli-android-arm64@<version>`.
- Current `0.1.56` checks continue to pass with five targets.
- Termux resolves to `android-arm64` and executes a verified native binary; no
  Linux binary is selected.
- Android x64 and missing/checksum-bad assets fail closed with clear errors.
- Release lockfile handling supports the first Android package publish without
  weakening verification of other lock changes.
- The feature branch contains no manifest-version bumps, changelog entry, or
  generated harness output churn; any upstream PR links maintainer issue
  approval and discloses AI assistance.
