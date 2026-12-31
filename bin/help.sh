#!/bin/bash
# Keep Make targets declarative, including help.
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
awk -F ':.*## ' '/^[a-z-]+:.*## / { printf "  %-18s %s\n", $1, $2 }' "$root/Makefile"
