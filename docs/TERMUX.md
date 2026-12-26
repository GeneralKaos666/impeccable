# Termux engine build (fork)

This fork builds the Impeccable engine natively for Android/Termux ARM64
(`aarch64-linux-android`). Releases are independent of the upstream engine
release pipeline.

## Install

Download the release assets:

- `impeccable-<version>-android-aarch64` — raw engine binary
- `impeccable_<version>-<revision>_aarch64.deb` — Termux package
- `SHA256SUMS` — checksums for both files

Install the package in Termux:

```sh
pkg install ./impeccable_<version>-<revision>_aarch64.deb
impeccable --version
```

The package installs:

- `$PREFIX/bin/impeccable` — wrapper that execs the engine
- `$PREFIX/libexec/impeccable/impeccable` — engine binary
- `$PREFIX/share/doc/impeccable/` — licence and notices

The package depends on `ca-certificates`.

## Release workflow

`.github/workflows/termux-release.yml` builds with Rust stable, Android NDK
r28b, and API 29, then runs the ELF gate and creates a GitHub release in the
fork.

Trigger it in either way:

- Manual dispatch: set `revision` (default `1`); `version` defaults to
  `ENGINE_VERSION`. The tag is `termux-v<version>-r<revision>`.
- Push a tag matching `termux-v<version>-r<revision>`.

The workflow uploads the raw binary, the `.deb`, and `SHA256SUMS`.

## Build and package locally

Prerequisites: Rust with the `aarch64-linux-android` target, Android NDK r28b,
`dpkg-deb`, `binutils`, and `sha256sum`.

```sh
export ANDROID_NDK_HOME=/path/to/android-ndk-r28b
export ANDROID_API=29

bash scripts/build-termux.sh
VERSION="$(tr -d '[:space:]' < ENGINE_VERSION)" REVISION=1 \
  bash scripts/package-termux-deb.sh
bash scripts/check-termux-elf.sh out/termux/impeccable
```

Outputs land in `out/termux/`.

`TERMUX_DRY_RUN=1 bash scripts/build-termux.sh` prints the resolved NDK, linker,
cargo, and ELF-gate commands without compiling.

On a low-memory device the release LTO link can run out of memory. Build the
lighter profile locally and package that binary:

```sh
cargo build --locked --profile ci -p impeccable
VERSION="$(tr -d '[:space:]' < ENGINE_VERSION)" REVISION=1 \
  BIN="target/ci/impeccable" bash scripts/package-termux-deb.sh
```
