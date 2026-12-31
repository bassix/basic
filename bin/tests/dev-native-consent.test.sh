#!/bin/bash
# Keep the launcher's focused Node regression in the script self-test discovery.
set -eu -o pipefail
exec node --test "$(dirname "$0")/dev-native-consent.test.mjs"
