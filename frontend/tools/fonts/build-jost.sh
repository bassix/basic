#!/usr/bin/env bash
# Rebuilds assets/fonts/jost/Jost-latin-wght.woff2 and OFL.txt from the pinned upstream commit (docs/fonts.md).
# Usage: bash tools/fonts/build-jost.sh          (run from anywhere; needs curl, python3 and network)
# Prints the sha256 of the result; it must equal the value recorded in docs/fonts.md.
set -euo pipefail

COMMIT=35f141c970538f1ed0f235789c19156b3ce2a762
SOURCE_SHA256=2723f6c11ca685c2fd2d90e77ffb7fb2a8138bbd46b6192fcbc566faa24cc9f5
OFL_SHA256=3cc70947dfb71a1afa639b26efa7939e792c9dbf32652332aab57c356697f77b
BASE=https://raw.githubusercontent.com/indestructible-type/Jost/$COMMIT
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
OUT=$HERE/../../assets/fonts/jost
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

fetch() { # <path> <sha256> <target>
  curl -sSfL -o "$3" "$BASE/$1"
  echo "$2  $3" | shasum -a 256 -c - >/dev/null || { echo "checksum mismatch for $1" >&2; exit 1; }
}

fetch fonts/Jost-VF.ttf "$SOURCE_SHA256" "$WORK/Jost-VF.ttf"
fetch OFL.txt "$OFL_SHA256" "$WORK/OFL.txt"

python3 -m venv "$WORK/venv"
"$WORK/venv/bin/pip" install --quiet fonttools==4.67.0 brotli==1.2.1
mkdir -p "$OUT"
"$WORK/venv/bin/python" -I "$HERE/build-jost.py" "$WORK/Jost-VF.ttf" "$OUT/Jost-latin-wght.woff2"
cp "$WORK/OFL.txt" "$OUT/OFL.txt"
shasum -a 256 "$OUT/Jost-latin-wght.woff2" "$OUT/OFL.txt"
