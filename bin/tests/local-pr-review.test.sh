#!/bin/bash
set -eu
exec python3 "$(dirname "$0")/local-pr-review.test.py"
