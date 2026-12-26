#!/usr/bin/env bash
# Package the Termux/Android engine build as a raw binary and a .deb.
#
#   VERSION=0.1.56 REVISION=1 scripts/package-termux-deb.sh
#
# Env:
#   VERSION    engine version X.Y.Z (default: ENGINE_VERSION)
#   REVISION   positive package revision (default: 1)
#   BIN        engine binary (default: out/termux/impeccable)
#   OUT        output directory (default: out/termux)
#   WORK       staging directory (default: work/termux)
#
# Outputs in OUT:
#   impeccable-<version>-android-aarch64
#   impeccable_<version>-<revision>_aarch64.deb
#   SHA256SUMS
set -euo pipefail
umask 022

case "${BASH_SOURCE[0]}" in
    */*) SELF_DIR="${BASH_SOURCE[0]%/*}" ;;
    *) SELF_DIR="." ;;
esac
REPO_ROOT="$(cd "$SELF_DIR/.." && pwd)"

ENGINE_VERSION="$(tr -d '[:space:]' < "$REPO_ROOT/ENGINE_VERSION")"
VERSION="${VERSION:-$ENGINE_VERSION}"
REVISION="${REVISION:-1}"
BIN="${BIN:-$REPO_ROOT/out/termux/impeccable}"
OUT="${OUT:-$REPO_ROOT/out/termux}"
WORK="${WORK:-$REPO_ROOT/work/termux}"

die() {
    echo "package-termux-deb: $*" >&2
    exit 1
}

[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
    die "VERSION must be X.Y.Z (got ${VERSION:-empty})"
[[ "$REVISION" =~ ^[1-9][0-9]*$ ]] ||
    die "REVISION must be a positive integer (got ${REVISION:-empty})"
[ -x "$BIN" ] || die "missing binary or not executable: $BIN (run scripts/build-termux.sh first)"
command -v dpkg-deb >/dev/null 2>&1 || die "dpkg-deb not found (install dpkg or dpkg-dev)"
command -v sha256sum >/dev/null 2>&1 || die "sha256sum not found (install coreutils)"

mkdir -p "$OUT" "$WORK"

RAW="$OUT/impeccable-${VERSION}-android-aarch64"
DEB="$OUT/impeccable_${VERSION}-${REVISION}_aarch64.deb"
DEB_ROOT="$WORK/deb-root"
PREFIX_DIR="$DEB_ROOT/data/data/com.termux/files/usr"

rm -rf "$DEB_ROOT"
mkdir -p "$PREFIX_DIR/bin" "$PREFIX_DIR/libexec/impeccable" "$PREFIX_DIR/share/doc/impeccable" "$DEB_ROOT/DEBIAN"

echo "==> raw binary"
install -m 0755 "$BIN" "$RAW"

echo "==> wrapper and engine"
install -m 0755 "$BIN" "$PREFIX_DIR/libexec/impeccable/impeccable"
cat > "$PREFIX_DIR/bin/impeccable" <<'WEOF'
#!/data/data/com.termux/files/usr/bin/sh
# impeccable - wrapper for the Impeccable engine on Android/Termux
set -eu
SELF="$(readlink -f "$0" 2>/dev/null || echo "$0")"
DIR="$(CDPATH= cd -- "$(dirname "$SELF")" && pwd)"
PREFIX="${PREFIX:-/data/data/com.termux/files/usr}"
BIN=""
for candidate in \
    "$DIR/../libexec/impeccable/impeccable" \
    "$PREFIX/libexec/impeccable/impeccable"
do
    if [ -x "$candidate" ]; then
        BIN="$candidate"
        break
    fi
done
if [ -z "$BIN" ]; then
    echo "impeccable: error: could not find the Impeccable engine binary" >&2
    exit 127
fi
exec "$BIN" "$@"
WEOF
chmod 0755 "$PREFIX_DIR/bin/impeccable"

echo "==> docs"
install -m 0644 "$REPO_ROOT/LICENSE" "$PREFIX_DIR/share/doc/impeccable/LICENSE"
install -m 0644 "$REPO_ROOT/NOTICE.md" "$PREFIX_DIR/share/doc/impeccable/NOTICE.md"

echo "==> control"
INSTALLED_SIZE="$(du -sk "$DEB_ROOT/data" | cut -f1)"
cat > "$DEB_ROOT/DEBIAN/control" <<EOF
Package: impeccable
Version: ${VERSION}-${REVISION}
Architecture: aarch64
Maintainer: GeneralKaos666 <xkiller1177@gmail.com>
Installed-Size: ${INSTALLED_SIZE}
Depends: ca-certificates
Section: utils
Priority: optional
Homepage: https://github.com/GeneralKaos666/impeccable
Vcs-Git: https://github.com/GeneralKaos666/impeccable.git
Vcs-Browser: https://github.com/GeneralKaos666/impeccable
Description: Impeccable engine binary for Android/Termux
 Native Android/aarch64 build of the Impeccable engine for Termux.
EOF
chmod 0755 "$DEB_ROOT" "$DEB_ROOT/DEBIAN"
chmod 0644 "$DEB_ROOT/DEBIAN/control"
find "$DEB_ROOT" -type d -exec chmod 0755 {} +

echo "==> deb"
rm -f "$DEB"
dpkg-deb -b "$DEB_ROOT" "$DEB" >/dev/null
chmod 0644 "$DEB"

echo "==> checksums"
rm -f "$OUT/SHA256SUMS"
(
    cd "$OUT"
    sha256sum "$(basename "$RAW")" "$(basename "$DEB")" > SHA256SUMS
)
chmod 0644 "$OUT/SHA256SUMS"

ls -lh "$RAW" "$DEB" "$OUT/SHA256SUMS"
