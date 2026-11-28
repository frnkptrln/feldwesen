#!/bin/zsh
# Lokaler Build aus den mitgelieferten Quellen; funktioniert auch außerhalb des App-Bundles.
set -eu
cd -- "${0:A:h}"
build_dir="$(mktemp -d "${TMPDIR:-/tmp}/feldwesen.XXXXXXXX")"
trap 'rm -rf -- "$build_dir"' EXIT
if ! xcrun --find swiftc >/dev/null 2>&1; then
    print -u2 'Zum lokalen Bauen werden die Command Line Tools für Xcode benötigt. Das beiliegende Feldwesen.app ist bereits gebaut.'
    exit 1
fi
print 'Feldwesen wird lokal gebaut …'
xcrun swiftc -O -module-name Feldwesen Feldwesen.swift Mikroskop.swift -o "$build_dir/Feldwesen"
"$build_dir/Feldwesen" --shader "$PWD/Kultur.metal" "$@"
