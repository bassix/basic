#!/bin/bash
# Build-out E2E specs (#1023): frontend/libs/project/e2e/ is a build-out path that Playwright runs through the project
# `project` without editing starter files, Jest ignores it, and the starter projects stay in the config.
set -u
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

PW="$T_ROOT/frontend/e2e/playwright.config.ts"
echo "# the project project picks up the build-out folder"
assert_contains "$PW" "name: 'project'," "playwright config has the project project"
assert_contains "$PW" "testDir: '../libs/project/e2e'," "project testDir is the build-out folder"
assert_contains "$PW" "testMatch: '**/*.spec.ts'," "every spec of the folder runs"
assert_contains "$PW" "'public/website.spec.ts'," "starter website project still lists its specs"
assert_contains "$PW" "'native/admin.spec.ts'," "starter admin project still lists its specs"
assert_contains "$T_ROOT/frontend/jest.config.mjs" "<rootDir>/libs/project/e2e/" "Jest ignores the build-out e2e folder"
assert_file "$T_ROOT/frontend/libs/project/e2e/home.spec.ts" "example spec exists"

echo "# the folder is a build-out path (no starter-guard change needed)"
covered=$(jq -r '.buildOutPaths[]' "$T_ROOT/.starter.json" | grep -Fx 'frontend/libs/project/**')
assert_eq "frontend/libs/project/**" "$covered" ".starter.json covers frontend/libs/project/e2e"
assert_contains "$T_ROOT/docs/extension-points/adding-build-out-e2e-specs.md" "Adding build-out E2E specs" "documented in the extension chapter"

echo "# visual references of a build-out (#1311)"
VIS="$T_ROOT/bin/e2e-visual.sh"
assert_contains "$PW" "E2E_VISUAL_SNAPSHOT_DIR" "the snapshot path template takes the folder from the script"
BO="$T_DIR/buildout"
mkdir -p "$BO/bin" "$BO/frontend/e2e"
cp "$VIS" "$BO/bin/e2e-visual.sh"
snap_plan() { (cd "$BO" && env -u CI BASIC_ROOT="$BO" E2E_VISUAL_PLAN=1 bash bin/e2e-visual.sh "$@"); }
rm -f "$BO/.starter.lock"
assert_eq "snapshot_dir=visual/__screenshots__" "$(snap_plan)" "the starter keeps its own references"
touch "$BO/.starter.lock"
out=$(snap_plan); rc=$?
assert_eq "0" "$rc" "a build-out without baselines ends green"
assert_contains <(printf '%s' "$out") 'make e2e-visual ARGS="--update-snapshots"' "the notice names the remedy"
assert_eq "snapshot_dir=../libs/project/e2e/visual/__screenshots__" "$(snap_plan --update-snapshots)" "update writes the build-out folder"
mkdir -p "$BO/frontend/libs/project/e2e/visual/__screenshots__"
touch "$BO/frontend/libs/project/e2e/visual/__screenshots__/a-light.png"
assert_eq "snapshot_dir=../libs/project/e2e/visual/__screenshots__" "$(snap_plan)" "with baselines a build-out compares there"
assert_contains <(jq -r '.buildOutPaths[]' "$T_ROOT/.starter.json") "frontend/libs/project/**" "the build-out references are a build-out path, so a starter update never overwrites them"
assert_contains "$PW" "updateSnapshots: process.env['CI'] ? 'none' : 'missing'" "CI never writes a missing reference"
(cd "$BO" && CI=1 E2E_VISUAL_PLAN=1 bash bin/e2e-visual.sh >/dev/null 2>&1); assert_eq "1" "$?" "the plan hook is refused in CI"

finish
