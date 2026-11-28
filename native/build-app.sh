#!/bin/sh
# Build the distributable Apple Silicon application and include its editable sources.
set -eu
source_dir=$(CDPATH= cd "$(dirname "$0")" && pwd)
archive=${1:-"$(pwd)/Feldwesen-Metal-Mac.zip"}
stage=$(mktemp -d "${TMPDIR:-/tmp}/feldwesen-release.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
package=$stage/Feldwesen-Metal
contents=$package/Feldwesen.app/Contents
mkdir -p "$contents/MacOS" "$contents/Resources"
cp "$source_dir/Info.plist" "$contents/"
cp "$source_dir/Feldwesen.icns" "$source_dir/Kultur.metal" "$contents/Resources/"
cp "$source_dir/Feldwesen.swift" "$source_dir/Mikroskop.swift" "$source_dir/Kultur.metal" \
   "$source_dir/Feldwesen-starten.command" "$source_dir/LIESMICH.md" "$package/"
xcrun --sdk macosx swiftc -O -target arm64-apple-macos13.0 -module-name Feldwesen \
    "$source_dir/Feldwesen.swift" "$source_dir/Mikroskop.swift" -o "$contents/MacOS/Feldwesen"
codesign --force --sign - "$package/Feldwesen.app"
codesign --verify --strict "$package/Feldwesen.app"
(cd "$stage" && /usr/bin/zip -q -r -X release.zip Feldwesen-Metal)
mv "$stage/release.zip" "$archive"
