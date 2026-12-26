#!/usr/bin/env bash
# Cross-build the Impeccable engine for Android/Termux (aarch64-linux-android)
# with the Android NDK r28b and API 29.
#
#   ANDROID_NDK_HOME=/path/to/android-ndk-r28b scripts/build-termux.sh
#
# Env:
#   ANDROID_NDK_HOME / ANDROID_NDK_LATEST_HOME / ANDROID_HOME / ANDROID_SDK_ROOT
#   NDK_PREBUILT        linux-x86_64 or linux-arm64 (default: host match)
#   ANDROID_API         target API level (default: 29)
#   CARGO_TARGET_DIR    cargo target directory (default: <repo>/target)
#   OUT                 output directory (default: <repo>/out/termux)
#   TERMUX_DRY_RUN=1    print resolved commands without running them
set -euo pipefail

case "${BASH_SOURCE[0]}" in
    */*) SELF_DIR="${BASH_SOURCE[0]%/*}" ;;
    *) SELF_DIR="." ;;
esac
REPO_ROOT="$(cd "$SELF_DIR/.." && pwd)"

TARGET="aarch64-linux-android"
API="${ANDROID_API:-29}"
DRY_RUN="${TERMUX_DRY_RUN:-0}"
OUT="${OUT:-$REPO_ROOT/out/termux}"
CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$REPO_ROOT/target}"

die() {
    echo "build-termux: $*" >&2
    exit 1
}

case "$API" in
    ''|*[!0-9]*) die "ANDROID_API must be a positive integer (got ${API:-empty})" ;;
esac
[ "$API" -ge 21 ] || die "ANDROID_API must be at least 21 (got $API)"

discover_ndk() {
    local ndk="${ANDROID_NDK_HOME:-${ANDROID_NDK_LATEST_HOME:-}}" sdk candidate
    if [ -z "$ndk" ]; then
        for sdk in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}"; do
            [ -n "$sdk" ] && [ -d "$sdk/ndk" ] || continue
            candidate="$(find "$sdk/ndk" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1)"
            if [ -n "$candidate" ]; then
                ndk="$candidate"
                break
            fi
        done
    fi
    printf '%s' "$ndk"
}

NDK="$(discover_ndk)"
[ -n "$NDK" ] && [ -d "$NDK" ] ||
    die "Android NDK not found: set ANDROID_NDK_HOME (or ANDROID_NDK_LATEST_HOME / ANDROID_HOME)"
NDK="${NDK%/}"

NDK_BIN=""
if [ -n "${NDK_PREBUILT:-}" ]; then
    NDK_BIN="$NDK/toolchains/llvm/prebuilt/$NDK_PREBUILT/bin"
else
    case "$(uname -m)" in
        x86_64|amd64) host_prebuilt="linux-x86_64" ;;
        aarch64|arm64) host_prebuilt="linux-arm64" ;;
        *) host_prebuilt="" ;;
    esac
    if [ -n "$host_prebuilt" ] && [ -d "$NDK/toolchains/llvm/prebuilt/$host_prebuilt/bin" ]; then
        NDK_BIN="$NDK/toolchains/llvm/prebuilt/$host_prebuilt/bin"
    else
        count=0
        for dir in "$NDK"/toolchains/llvm/prebuilt/*/bin; do
            [ -d "$dir" ] || continue
            count=$((count + 1))
            NDK_BIN="$dir"
        done
        [ "$count" -eq 1 ] ||
            die "cannot choose an NDK prebuilt directory; set NDK_PREBUILT (linux-x86_64 or linux-arm64)"
    fi
fi
[ -d "$NDK_BIN" ] || die "NDK prebuilt bin directory not found: $NDK_BIN"

CC="$NDK_BIN/${TARGET}${API}-clang"
CXX="${CC}++"
AR="$NDK_BIN/llvm-ar"
[ -x "$CC" ] || die "no NDK clang at $CC (need NDK r28b or newer for API $API)"
[ -x "$CXX" ] || die "no NDK clang++ at $CXX"
[ -x "$AR" ] || die "no NDK llvm-ar at $AR"

export CC_aarch64_linux_android="$CC"
export CXX_aarch64_linux_android="$CXX"
export AR_aarch64_linux_android="$AR"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$CC"
export CARGO_TARGET_DIR

BIN="$CARGO_TARGET_DIR/$TARGET/release/impeccable"

if [ "$DRY_RUN" = 1 ]; then
    echo "==> build-termux dry run"
    printf '  export CC_aarch64_linux_android=%q\n' "$CC"
    printf '  export CXX_aarch64_linux_android=%q\n' "$CXX"
    printf '  export AR_aarch64_linux_android=%q\n' "$AR"
    printf '  export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER=%q\n' "$CC"
    printf '  export CARGO_TARGET_DIR=%q\n' "$CARGO_TARGET_DIR"
    printf '  cargo build --locked --release -p impeccable --target %s\n' "$TARGET"
    printf '  install -m 755 %q %q\n' "$BIN" "$OUT/impeccable"
    printf '  bash %q %q\n' "$REPO_ROOT/scripts/check-termux-elf.sh" "$OUT/impeccable"
    exit 0
fi

command -v cargo >/dev/null 2>&1 || die "cargo not found (install Rust)"
command -v rustc >/dev/null 2>&1 || die "rustc not found (install Rust)"
command -v install >/dev/null 2>&1 || die "install not found (install coreutils)"
LIBDIR="$(rustc --print target-libdir --target "$TARGET" 2>/dev/null || true)"
[ -n "$LIBDIR" ] && [ -d "$LIBDIR" ] ||
    die "Rust target $TARGET is not installed (run: rustup target add $TARGET)"

echo "==> cargo build ($TARGET, release)"
(cd "$REPO_ROOT" && cargo build --locked --release -p impeccable --target "$TARGET")
[ -f "$BIN" ] || die "cargo build produced no binary at $BIN"

mkdir -p "$OUT"
install -m 0755 "$BIN" "$OUT/impeccable"

echo "==> ELF gate"
bash "$REPO_ROOT/scripts/check-termux-elf.sh" "$OUT/impeccable"
echo "built: $OUT/impeccable"
