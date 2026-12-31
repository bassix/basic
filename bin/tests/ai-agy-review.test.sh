#!/bin/bash
# Exercise publication, dispatch and scheduling with the same offline snapshot.
. "$(dirname "$0")/flow-fixture.sh"
cp "$T_ROOT/bin/ai-agy-review.sh" "$BASIC_ROOT/bin/"
rules=bin/lib/agy-sensitive.json
cp "$T_ROOT/$rules" "$BASIC_ROOT/$rules"
export GITEA_TOKEN_AGY=fixture-agy-canary
body="$T_DIR/verdict"
printf 'Blocker IDs: none\nfixture-agy-canary\n' >"$body"
merge="$BASIC_ROOT/bin/pr-automerge.sh"
dispatch="$BASIC_ROOT/bin/review-dispatch.sh"

codex_work() {
	setup_flow
	commit_model codex-bot
	mutate pr '.user.login="codex-bot"'
}

approved() {
	codex_work
	approval
	mutate reviews '.[0].user.login="agy-bot"'
}

blocked() {
	run "$merge" 5
	assert_rc 1 "$1"
	assert_not_contains "$BASIC_ROOT/api.calls" '/pulls/5/merge' "$1 prevents scheduling"
}

codex_work
"$BASIC_ROOT/bin/factory-stop.sh" on freeze || exit 1
run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$body"
assert_rc 7 'factory stop prevents publication'
assert_eq '' "$(cat "$BASIC_ROOT/api.calls")" 'stop precedes all API calls'
"$BASIC_ROOT/bin/factory-stop.sh" off || exit 1
run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$body"
assert_rc 0 'agy reviews Codex work'
assert_contains "$BASIC_ROOT/reviews.json" 'agy-bot' 'dedicated token publishes'
assert_contains "$BASIC_ROOT/reviews.json" "Head-SHA: \`$SHA\`" 'head trail'
assert_contains "$BASIC_ROOT/reviews.json" 'agy review · round 1' 'round trail'
assert_not_contains "$BASIC_ROOT/reviews.json" fixture-agy-canary 'masked body'
assert_not_contains "$T_OUT" fixture-agy-canary 'masked output'
assert_not_contains "$T_ERR" fixture-agy-canary 'masked diagnostics'
run "$dispatch" once
assert_rc 0 'dispatch accepts existing agy review'
assert_eq '' "$(cat "$BASIC_ROOT/model.calls")" 'no duplicate reviewer'
assert_eq "$SHA" "$(jq -r .head_commit_id "$BASIC_ROOT/merge.json")" 'agy alone schedules only the approved head'

# Isolate each attribution from the ordinary mixed-author refusal.
. "$T_ROOT/bin/lib/review-authors.sh"
for change in '.user.login="agy-bot"' '.author.login="agy-bot"' '.committer.login="agy-bot"' \
	'.commit.author.name="AGY"' '.commit.committer.name="agy-bot"' '.commit.message="Co-authored-by: agy <a@example.invalid>"'; do
	setup_flow
	commit_model human
	if [ "$change" = '.user.login="agy-bot"' ]; then mutate pr "$change"; else mutate commits ".[0]$change"; fi
	run agy_eligible "$BASIC_ROOT" "$SHA"
	assert_rc 1 "sole agy attribution refuses $change"
done

for change in 'pr .user.login="agy-bot"' 'commits .[0].commit.author.name="agy-bot"' \
	'commits .[0].commit.committer.email="agy-bot@example.invalid"' \
	'commits .[0].commit.message="Feature\nCo-Authored-By: AGY <a@example.invalid>"' \
	'commits .[0].commit.message="Feature\nCo-Authored-By: Gemini <noreply@google.com>"' \
	'commits .[0].commit.message="Feature\ncO-aUtHoReD-bY: aNtIgRaViTy <a@example.invalid>"' \
	'pr .base.ref="main"' 'pr .head.ref="release/v1.0.0"' 'pr .head.ref="hotfix/9-fix"' \
	'pr .head.ref="chore/9-backmerge-v1.0.0"'; do
	codex_work
	mutate "${change%% *}" "${change#* }"
	run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$body"
	assert_rc 5 "publication refuses $change"
	assert_not_contains "$BASIC_ROOT/api.calls" 'POST /repos/test/basic/pulls/5/reviews' 'no formal verdict'
	approval
	mutate reviews '.[0].user.login="agy-bot"'
	blocked "$change"
done

codex_work
FAKE_ADMIN=true run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$body"
assert_rc 5 'admin cannot publish'
FAKE_LOGIN=claude-bot run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$body"
assert_rc 5 'wrong identity cannot publish'
FAKE_TARGET_RACE=1 run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$body"
assert_rc 5 'changed target before publication'
codex_work
FAKE_HEAD_RACE=1 run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$body"
assert_rc 1 'changed head before publication'
assert_eq '[]' "$(cat "$BASIC_ROOT/reviews.json")" 'no raced review'
codex_work
printf 'Blocker IDs: missing@page.ts\n' >"$body"
run "$SCRIPT" review-pr 5 "$SHA" REQUEST_CHANGES "$body"
assert_rc 3 'posts a formal objection'
assert_contains "$BASIC_ROOT/reviews.json" REQUEST_CHANGES 'objection stored'

for config in .env.dist nested/app/.env.local .gitleaks.toml .gitleaksignore .markdownlint-cli2.jsonc .prettierignore \
	backend/.php-cs-fixer.dist.php backend/deptrac.yaml backend/phpstan.dist.neon backend/rector.php \
	backend/composer.json backend/tests/bootstrap.php bin/backend-test-suites.php \
	frontend/.prettierrc frontend/.stylelintrc.json frontend/angular.json frontend/biome.json \
	frontend/jest.config.mjs frontend/setup-jest.ts frontend/package.json frontend/tsconfig.spec.json \
	frontend/e2e/playwright.config.ts frontend/e2e/playwright.gate.config.ts frontend/tools/e2e-groups.mjs; do
	jq -n --arg path "$config" '[{filename:$path}]' >"$BASIC_ROOT/files.json"
	run agy_paths_clear "$BASIC_ROOT/files.json"
	assert_rc 1 "$config defines a check"
done

for path in backend/src/Core/Identity/Login.php frontend/permissions.ts backend/src/Core/Customers/Person.php \
	backend/src/Core/Shared/Application/RememberedDevicePolicy.php \
	backend/src/Core/Blog/Infrastructure/TokenCurrentActor.php \
	backend/src/Core/Content/Infrastructure/Persistence/DbalPageEditor.php \
	frontend/apps/admin/src/app/app.routes.ts \
	backend/src/Core/Site/Domain/Operator.php \
	frontend/libs/core/contexts/website/api/operator.ts \
	bin/lib/env-value.sh \
	bin/lib/media-lock.sh \
	bin/lib/worker-pause.sh \
	frontend/apps/admin/src/app/app.config.ts \
	frontend/apps/public/src/server/token-page-headers.ts \
	frontend/libs/core/api/api-client.ts \
	backend/bin/media-lock.php \
	docker/nginx.conf bin/deploy.sh bin/backup.sh bin/restore.sh bin/lib/flow.sh bin/pr-merge.sh \
	backend/.env bin/check/backend-test.sh bin/tests/example.test.sh .gitea/workflows/ci.yml .githooks/pre-commit \
	backend/phpunit.dist.xml frontend/eslint.config.mjs \
	bin/check/scripts.sh bin/check/affected.sh bin/tests/critical.txt bin/tests/parts.sh bin/tests/run.sh bin/tests/lib.sh \
	bin/tests/serial.txt bin/tests/seconds.txt bin/lib/cpu-count.sh bin/tests/stubs/curl \
	bin/lib/agy-sensitive.json renamed missing malformed empty; do
	approved
	case "$path" in
	renamed) mutate files '.[0].previous_filename="backend/src/Core/Identity/Old.php"' ;;
	missing) mv "$BASIC_ROOT/$rules" "$T_DIR/saved" ;;
	malformed) echo '{}' >"$BASIC_ROOT/$rules" ;;
	empty) mutate files '[]' ;;
	*) mutate files ". += [{filename:\"$path\"}]" ;;
	esac
	blocked "$path requires a second reviewer"
	mutate reviews '. += [.[0] | .id=2 | .user.login="claude-bot"]'
	run "$merge" 5
	assert_rc 0 "$path with current Claude approval"
	assert_file "$BASIC_ROOT/merge.json" 'second review permits scheduling'
	cp "$T_ROOT/$rules" "$BASIC_ROOT/$rules"
done
approved
mutate files '.[0].filename="backend/src/Core/Identity/Guard.php"'
mutate reviews '. += [.[0] | .id=2 | .user.login="claude-bot" | .commit_id="old"]'
blocked 'old second approval'
mutate reviews '. += [.[0] | .id=3 | .user.login="bassix"]'
blocked 'human approval cannot fill the second bot role'
run "$dispatch" once
assert_rc 0 'dispatcher obtains second approval'
assert_contains "$BASIC_ROOT/model.calls" claude 'ordinary independent route'
assert_file "$BASIC_ROOT/merge.json" 'dispatch schedules after second approval'

setup_flow
approval
mutate files '.[0].filename="bin/backup.sh"'
mutate reviews '. += [.[0] | .id=2 | .user.login="agy-bot"]'
run "$merge" 5
assert_rc 0 'current Codex review covers sensitive Claude work alongside agy'
assert_file "$BASIC_ROOT/merge.json" 'second reviewer can approve first'
assert_eq '' "$(jq 'map(select(.user.login=="agy-bot"))' "$BASIC_ROOT/reviews.json" |
	merge_verdict codex-bot codex-bot "$SHA")" 'main review selector never accepts agy for Claude work'

for ci in failure pending; do
	approved
	FAKE_CI=$ci blocked "$ci CI"
done
for filter in '.[0].commit_id="old"' '.[0].dismissed=true' '.[0].stale=true' \
	'. += [.[0] | .id=2 | .state="REQUEST_CHANGES"]' \
	'. += [.[0] | .id=2 | .state="REQUEST_CHANGES" | .user.login="visitor"]'; do
	approved
	mutate reviews "$filter"
	blocked "$filter"
done
approved
mutate reviews '. += [.[0] | .id=2 | .user.login="visitor" | .state="REQUEST_CHANGES"]
	| . += [.[1] | .id=3 | .state="COMMENT"]'
blocked 'a comment cannot clear an objection by the same reviewer'
mutate reviews '. += [.[1] | .id=4 | .state="APPROVED"]'
run "$merge" 5
assert_rc 0 'a later formal approval clears that objection'
assert_file "$BASIC_ROOT/merge.json" 'agy approval can now schedule the merge'
approved
mutate reviews '. += [.[0] | .id=2 | .state="COMMENT"]'
blocked 'a comment still invalidates an earlier approval'
finish
