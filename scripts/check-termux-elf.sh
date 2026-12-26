#!/usr/bin/env bash
# ELF gate for the Termux/Android engine binary.
#
#   scripts/check-termux-elf.sh <file> [...]
#
# Asserts the artifact is an AArch64 PIE ELF with the Bionic interpreter
# (/system/bin/linker64), needs no glibc or musl library, and exports no
# undefined __errno_location symbol (the musl errno shim).
#
# Tool overrides: READELF=, NM= (used by tests).
set -euo pipefail

die() {
    echo "check-termux-elf: $*" >&2
    exit 1
}

usage() {
    echo "usage: check-termux-elf.sh <file> [...]" >&2
}

[ "$#" -gt 0 ] || { usage; exit 2; }

READELF_BIN="${READELF:-}"
if [ -z "$READELF_BIN" ]; then
    for candidate in readelf greadelf llvm-readelf; do
        if command -v "$candidate" >/dev/null 2>&1; then
            READELF_BIN="$candidate"
            break
        fi
    done
fi
[ -n "$READELF_BIN" ] || die "no readelf found (install binutils or set READELF=)"

NM_BIN="${NM:-}"
if [ -z "$NM_BIN" ]; then
    for candidate in nm gnm llvm-nm; do
        if command -v "$candidate" >/dev/null 2>&1; then
            NM_BIN="$candidate"
            break
        fi
    done
fi
[ -n "$NM_BIN" ] || die "no nm found (install binutils or set NM=)"

for f in "$@"; do
    [ -f "$f" ] || die "no such file: $f"

    header="$("$READELF_BIN" -h "$f" 2>/dev/null)" || die "not an ELF file: $f"
    grep -qE 'Class:[[:space:]]+ELF64' <<< "$header" ||
        die "not ELF64: $f"
    grep -qE 'Data:.*little endian' <<< "$header" ||
        die "not little-endian ELF: $f"
    grep -qE 'Type:[[:space:]]+DYN' <<< "$header" ||
        die "not a PIE (DYN) executable: $f"
    grep -qE 'Machine:[[:space:]]+AArch64' <<< "$header" ||
        die "wrong architecture: expected AArch64: $f"

    programs="$("$READELF_BIN" -l "$f" 2>/dev/null)" || die "cannot read program headers: $f"
    grep -q '/system/bin/linker64' <<< "$programs" ||
        die "missing Android Bionic interpreter /system/bin/linker64: $f"

    dynamic="$("$READELF_BIN" -d "$f" 2>/dev/null || true)"
    if grep -qE 'NEEDED.*(libc\.so\.6|libm\.so\.6)' <<< "$dynamic"; then
        die "glibc library needed by $f:
$(grep NEEDED <<< "$dynamic")"
    fi
    if grep -qE 'NEEDED.*(libc\.musl|ld-musl)' <<< "$dynamic"; then
        die "musl library needed by $f:
$(grep NEEDED <<< "$dynamic")"
    fi

    undefined="$("$NM_BIN" -D -u "$f" 2>/dev/null)" || die "nm failed on $f"
    if grep -q '__errno_location' <<< "$undefined"; then
        die "undefined __errno_location in $f (musl errno shim leaked into the Bionic build)"
    fi

    echo "check-termux-elf: $f OK"
done
