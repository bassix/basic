#!/bin/bash
# Shared by both formal review suites and pr-merge. All refs belong to their private fixtures.
release_commit() {
	git -C "$REPO" -c user.name="$1" commit-tree "$2" -m "$3" -p "$4"
}

release_tree() (
	export GIT_INDEX_FILE="$T_DIR/release-index"
	git -C "$REPO" read-tree "$1" || exit 1
	local object=${5:-$blob}
	git -C "$REPO" update-index --add --cacheinfo "$2,$object,$3" || exit 1
	if [ -n "${4:-}" ]; then
		git -C "$REPO" update-index --force-remove -- "$4" || exit 1
	fi
	git -C "$REPO" write-tree
)

# proof_jobs <run id> <commit> <conclusion of the proof> [head_branch]: a green job and the proof of a complete run, in the compact shape of the API.
proof_jobs() {
	jq -nc --argjson i "$1" --arg c "$2" --arg r "$3" --arg b "${4:-}" '{total_count:2,jobs:[("ci / docs", "success"), ("Release · Proof", $r)] | [.[:2], .[2:]] | to_entries | map(
		{id:(.key + 1),run_id:$i,name:.value[0],labels:["x"],run_attempt:1,head_sha:$c} + (if $b == "" then {} else {head_branch:$b} end) + {status:"completed",conclusion:.value[1],steps:[]})}'
}

# full_run <commit> <status> <conclusion>: the nightly run 6200
full_run() {
	jq -nc --arg c "$1" --arg s "$2" --arg r "$3" '{id:6200,path:"ci.yml@refs/heads/develop",event:"schedule",run_attempt:1,head_sha:$c,head_branch:"develop",status:$s,conclusion:$r}'
}

# release_run_routes <scenario> <commit> <proof> <other commit>: run 6200, its jobs and the newer runs. The newer ones are a cancelled run of
# the same commit and a red one of another commit; scenario newerred adds a red one, and in cancelledred a job of the cancelled run failed.
release_run_routes() {
	# the proof is green, but the run is not, has not ended, or its jobs arrive cut off
	[ "$1" != runred ] || stub_route GET "^$R/actions/runs/6200\$" 200 "$(full_run "$2" completed failure)"
	[ "$1" != runopen ] || stub_route GET "^$R/actions/runs/6200\$" 200 "$(full_run "$2" in_progress '')"
	[ "$1" != cutjobs ] || stub_route GET "^$R/actions/runs/6200/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6200 "$2" "$3" develop | sed 's/}$//')"
	stub_route GET "^$R/actions/runs/6200\$" 200 "$(full_run "$2" completed success)"
	stub_route GET "^$R/actions/runs/6200/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6200 "$2" "$3" develop)"
	[ "$1" != emptyjobs ] || stub_route GET "^$R/actions/runs/6202/jobs\\?limit=50&page=1\$" 200 ''
	# a newer run whose list cannot be trusted never counts as one without a failed job: one id twice on a page or on two pages, no id
	[ "$1" != twicejobs ] || stub_route GET "^$R/actions/runs/6202/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6202 "$2" success develop | jq -c '.jobs[1].id = 1')"
	[ "$1" != twicepages ] || {
		stub_route GET "^$R/actions/runs/6202/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6202 "$2" success develop | jq -c '.jobs |= .[:1]')"
		stub_route GET "^$R/actions/runs/6202/jobs\\?limit=50&page=2\$" 200 "$(proof_jobs 6202 "$2" success develop | jq -c '.jobs |= .[:1]')"
	}
	[ "$1" != noidjobs ] || stub_route GET "^$R/actions/runs/6202/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6202 "$2" success develop | jq -c 'del(.jobs[].id)')"
	stub_route GET "^$R/actions/runs/6202/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6202 "$2" "$([ "$1" = cancelledred ] && echo failure || echo cancelled)" develop)"
	stub_route GET "^$R/actions/runs/6204/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6204 "$2" failure develop)"
	# answers without content: a list of runs that says nothing, or one that does not know the named run
	[ "$1" != emptyruns ] || stub_route GET "^$R/actions/runs\\?head_sha=$2&limit=50\$" 200 ''
	[ "$1" != norunlist ] || stub_route GET "^$R/actions/runs\\?head_sha=$2&limit=50\$" 200 '{"workflow_runs":[],"total_count":0}'
	stub_route GET "^$R/actions/runs\\?head_sha=$2&limit=50\$" 200 "$(jq -nc --arg c "$2" --arg o "$4" --arg s "$1" '
		def run($id; $commit; $r): {id:$id,path:"ci.yml@refs/heads/develop",event:"schedule",head_sha:$commit,status:"completed",conclusion:$r};
		{workflow_runs:([run(6203; $o; "failure"), run(6202; $c; "cancelled"), run(6200; $c; "success"), run(6199; $c; "failure")]
			+ if $s == "newerred" then [run(6204; $c; "failure")] else [] end)}
		| if $s == "shortlist" then .workflow_runs |= map(select(.id > 6200)) | .total_count = 60 else .total_count = (.workflow_runs | length) end')"
}

# own_run_routes <scenario> <head>: the runs of pull request 7 on its head, for a release that names no full run. The answer has no
# head_branch, as on the server. The commit statuses and the runs are green in every scenario, as after a shortened run.
own_run_routes() {
	stub_route GET "^$R/actions/runs\\?head_sha=$2&limit=50\$" 200 "$(jq -nc --arg c "$2" --arg s "$1" '
		def run($id; $pr): {id:$id,path:"ci.yml@refs/pull/\($pr)/head",event:"pull_request",run_attempt:1,head_sha:$c,status:"completed",conclusion:"success"};
		(if $s == "ownnone" then [] elif $s == "ownother" then [run(6212; 8)]
			elif $s == "ownred" then [run(6214; 7) + {path:"ci.yml@refs/heads/hotfix/9-x",event:"workflow_dispatch",conclusion:"failure"}, run(6212; 7)] else [run(6212; 7), run(6210; 7)] end) | {workflow_runs: ., total_count: length}')"
	stub_route GET "^$R/actions/runs/6214/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6214 "$2" failure)"
	stub_route GET "^$R/actions/runs/6212/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6212 "$2" "$([ "$1" = ownshort ] && echo skipped || echo success)")"
	stub_route GET "^$R/actions/runs/6210/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6210 "$2" success)"
}

release_cases() {
	local tool=$1 number=$2 author=$3 reviewer=$4 main blob product first cut develop tree parent scenario reason path
	local HEAD_SHA SHA PR_JSON COMMITS COMMITS_JSON PR_BASE PR_OPENER PR_HEAD_REF=release/v3.7.0
	local binary PLAN_SHA reviews n prompt fork extra expected FINAL_OPENER
	# Only intercept the combined branch fetch. The second pass must see a moved ref
	# even when the API still reports the original snapshot.
	local original_path=$PATH PATH="$PATH" RELEASE_CHANGE
	export RELEASE_CHANGE
	mkdir -p "$T_DIR/release-bin"
	cat >"$T_DIR/release-bin/git" <<'STUB'
#!/bin/bash
PATH=${PATH#*:}
case "$*" in
"fetch -q --no-tags origin +refs/heads/main:"*)
	[ "$RELEASE_CHANGE" != unavailable ] || exit 1
	if [ -n "$RELEASE_CHANGE" ]; then
		if [ -f "$STUB_API_DIR/fetched" ]; then
			git push -q -f origin "$RELEASE_CHANGE" || exit 1
		fi
		touch "$STUB_API_DIR/fetched"
	fi ;;
esac
exec git "$@"
STUB
	chmod +x "$T_DIR/release-bin/git"
	# The starter-update suite also pushes to this bare repository through its upstream alias.
	git -C "$REPO" fetch -q origin '+refs/heads/main:refs/remotes/origin/main' || exit 1
	main=$(git -C "$REPO" rev-parse origin/main) || exit 1
	blob=$(printf 'release note\n' | git -C "$REPO" hash-object -w --stdin) || exit 1
	product=$(release_tree "$main" 100644 product.php) || exit 1
	product=$(release_tree "$product" 100644 UPGRADING.md) || exit 1
	product=$(release_tree "$product" 100644 changelog.d/consumed.md) || exit 1
	first=$(release_commit codex-bot "$product" feature "$main") || exit 1
	cut=$(release_commit claude-bot "$product" fix "$first") || exit 1
	develop=$(release_commit test "$product" later "$cut") || exit 1
	git -C "$REPO" push -q -f origin "$develop:refs/heads/develop" || exit 1
	extra='foreign reverted executable submodule hidden unavailable rename symlink mode nested version behind mixed merge target fork opener self missing'
	case "$tool:$author" in
	merge:codex-bot) extra='' ;;
	merge:*) extra="$extra moved identity ownnone ownother ownshort covered newerred cancelledred shortlist emptyruns norunlist emptyjobs twicejobs twicepages noidjobs noproof runred runopen cutjobs otherrun sametree sametreered sametreepull sametreeproof sametreeplain norun badrun draft draftqa" ;;
	claude:*) extra="$extra recut" ;;
	esac
	for scenario in valid $extra; do
		FINAL_OPENER=''
		full_run=''
		RELEASE_CHANGE=''
		PLAN_SHA=$main
		PR_BASE=main
		PR_OPENER=$author
		fork=bassix/basic
		parent=$cut
		tree=$(release_tree "$product" 100644 CHANGELOG.md) || exit 1
		reason=''
		expected=5
		case "$scenario" in
		valid)
			expected=0
			# The consumed fragment moves into the changelog. Both endpoints are allowed.
			tree=$(release_tree "$product" 100644 CHANGELOG.md changelog.d/consumed.md) || exit 1
			for path in docs/qa/v3.7.0.md docs/extension-points/index.md docs/api/topics/index.md plan/README.md changelog.d/a upgrading.d/b; do
				tree=$(release_tree "$tree" 100644 "$path") || exit 1
			done
			if [ "$tool" = claude ]; then
				binary=$(printf 'note\000visible detail\n' | git -C "$REPO" hash-object -w --stdin) || exit 1
				tree=$(release_tree "$tree" 100644 changelog.d/binary "" "$binary") || exit 1
			fi ;;
		foreign) reason=src/foreign.php; tree=$(release_tree "$tree" 100644 "$reason") || exit 1 ;;
		reverted)
			reason=src/transient.php
			parent=$(release_commit "$author" "$(release_tree "$product" 100644 "$reason")" transient "$cut") || exit 1 ;;
		executable) reason=changelog.d/tool; tree=$(release_tree "$tree" 100755 "$reason") || exit 1 ;;
		submodule | hidden)
			reason=changelog.d/module
			tree=$(release_tree "$tree" 160000 "$reason" "" "$cut") || exit 1
			if [ "$scenario" = hidden ]; then git -C "$REPO" config diff.ignoreSubmodules all; fi ;;
		unavailable) reason='Cannot fetch matching release refs'; RELEASE_CHANGE=unavailable ;;
		moved) reason='behind origin/main'; RELEASE_CHANGE="$develop:refs/heads/main" ;;
		identity) reason='Release identity changed'; FINAL_OPENER=test ;;
		recut)
			reason='Release cut changed'
			parent=$(release_commit "$author" "$tree" notes "$cut") || exit 1
			tree=$(release_tree "$tree" 100644 upgrading.d/more) || exit 1
			RELEASE_CHANGE="$parent:refs/heads/develop" ;;
		rename) reason=product.php; tree=$(release_tree "$product" 100644 CHANGELOG.md product.php) || exit 1 ;;
		symlink) reason=CHANGELOG.md; tree=$(release_tree "$tree" 120000 "$reason") || exit 1 ;;
		mode) reason=UPGRADING.md; tree=$(release_tree "$tree" 100755 "$reason") || exit 1 ;;
		nested) reason=changelog.d/nested/file; tree=$(release_tree "$tree" 100644 "$reason") || exit 1 ;;
		version) reason=docs/qa/v3.7.1.md; tree=$(release_tree "$tree" 100644 "$reason") || exit 1 ;;
		behind)
			reason='behind origin/main'
			PLAN_SHA=$(release_commit test "$product" hotfix "$main") || exit 1
			git -C "$REPO" push -q origin "$PLAN_SHA:refs/heads/main" || exit 1 ;;
		mixed) parent=$(release_commit "$reviewer" "$product" other "$cut") || exit 1 ;;
		merge) reason='must be linear'; parent=$(git -C "$REPO" commit-tree "$product" -p "$cut" -p "$main" -m merge) || exit 1 ;;
		target) reason='into main'; PR_BASE=develop ;;
		fork) reason='same-repository'; fork=other/basic ;;
		opener) PR_OPENER=$reviewer ;;
		self) [ "$tool" != merge ] || continue; PR_OPENER=test ;;
		# the full run that the description names (#2611)
		# without one the newest run of the pull request must hold the proof; the label and green statuses are no evidence
		ownnone | ownother) reason='names no full run, and its head has no run of the pipeline' ;;
		ownshort) reason='run 6212 does not prove a complete test: its job "Release · Proof" is not green or missing' ;;
		covered) expected=0; full_run="$cut success" ;;
		newerred) reason='a newer full run of the same files is red: 6204 (Release · Proof failed)'; full_run="$cut success" ;;
		cancelledred) reason='is red: 6202 (Release · Proof failed)'; full_run="$cut success" ;;
		shortlist | emptyruns | norunlist | emptyjobs | twicejobs | twicepages | noidjobs) reason='are not readable back to run 6200'; full_run="$cut success" ;;
		noproof) reason='run 6200 does not prove a complete test'; full_run="$cut skipped" ;;
		runred | runopen) reason='run 6200 is not green'; full_run="$cut success" ;;
		cutjobs) reason='run 6200 is not readable'; full_run="$cut success" ;;
		otherrun) reason="run 6200 tested ${main:0:12}, but the release was cut at ${cut:0:12}, and the two do not hold the same files"; full_run="$main success" ;;
		# another commit with the tree of the cut (#3068); a newer red run of the cut itself still counts
		sametree) expected=0; full_run="$first success" ;;
		# so does a complete run of a pull request; an ordinary one may be red for reasons of its own
		sametreepull) reason='a newer full run of the same files is red: 6205 (ci / docs failed)'; full_run="$first success" ;;
		# a required job was skipped, so only the proof is red
		sametreeproof) reason='a newer full run of the same files is red: 6205 (Release · Proof failed)'; full_run="$first success" ;;
		sametreeplain) expected=0; full_run="$first success" ;;
		sametreered) reason='a newer full run of the same files is red: 6204 (Release · Proof failed)'; full_run="$first success" ;;
		norun) reason='Full run 6200 of the release is not readable'; full_run=missing ;;
		badrun) reason='holds no run number'; full_run=bad ;;
		draft) reason='marked TODO(release)'; full_run=draft ;;
		draftqa)
			reason='marked TODO(release)'
			tree=$(release_tree "$tree" 100644 docs/qa/v3.7.0.md "" "$(printf 'TODO(release)\n' | git -C "$REPO" hash-object -w --stdin)") || exit 1 ;;
		esac
		if [ "$scenario" = self ]; then
			SHA=$(release_commit "$reviewer" "$tree" own "$parent") || exit 1
		else
			SHA=$(release_commit "$author" "$tree" release "$parent") || exit 1
		fi
		git -C "$REPO" push -q -f origin "$SHA:refs/pull/$number/head" || exit 1
		COMMITS=$(git -C "$REPO" log --format='%H %an' "$main..$SHA" | jq -Rsc '
			split("\n") | map(select(length > 0) | split(" ") |
				{sha:.[0],commit:{author:{name:.[1],email:"a@test.invalid"},
				committer:{name:.[1],email:"a@test.invalid"},message:"work"}})') || exit 1
		if [ "$scenario" = missing ]; then
			COMMITS=$(printf '%s' "$COMMITS" | jq --arg h "$SHA" 'map(select(.sha != $h))')
			reason='usable authors'
		fi
		if [ -n "$RELEASE_CHANGE" ]; then PATH="$T_DIR/release-bin:$original_path"; fi
		if [ "$tool" = merge ]; then
			HEAD_SHA=$SHA
			COMMITS_JSON=$COMMITS
			review_log "$SHA" "$(jq -rn 'now + 120 | floor | todate')" "$THREAD" APPROVED
			reviews="[$(review codex-bot APPROVED "$SHA" 5)]"
			if [ "$reviewer" = claude-bot ]; then
				reviews="[$(review claude-bot APPROVED "$SHA" 5 "Head-SHA: \`$SHA\`")]"
			fi
			release_body=$GOOD_BODY
			case "$full_run" in
			'') ;;
			draft) release_body="$GOOD_BODY"$'\nTODO(release): write this' ;;
			bad) release_body="$GOOD_BODY"$'\nFull-Run: the last nightly' ;;
			*) release_body="$GOOD_BODY"$'\nFull-Run: https://gitea.test/bassix/basic/actions/runs/6200' ;;
			esac
			# The label and the line in another field than the description say nothing; run 6200 would be good evidence.
			PR_EXTRA='{"labels":[{"name":"ci:full"}],"milestone":{"description":"text\nFull-Run: 6200\n"}}'
			setup "$release_body" "$reviews" "$green" "$good"
			PR_EXTRA=''
			case "$full_run" in
			*' '*)
				release_run_routes "$scenario" $full_run "$develop"
				stub_route GET "^$R/actions/runs\\?head_sha=$cut&limit=50\$" 200 "$(jq -nc --arg c "$cut" --arg s "$scenario" '
					(if ($s | startswith("sametreep")) then [{id:6205,path:"ci.yml@refs/pull/9/head",event:"pull_request",head_sha:$c,status:"completed",conclusion:"failure"}]
					elif $s == "sametreered" then [{id:6204,path:"ci.yml@refs/heads/develop",event:"schedule",head_sha:$c,status:"completed",conclusion:"failure"}] else [] end)
					| {workflow_runs: ., total_count: length}')"
				stub_route GET "^$R/actions/runs/6205/jobs\\?limit=50&page=1\$" 200 "$(proof_jobs 6205 "$cut" "$([ "$scenario" = sametreeplain ] && echo skipped || echo failure)" develop | jq -c --arg s "$scenario" '.jobs[0].conclusion = (if $s == "sametreeproof" then "skipped" else "failure" end)')"
				;;
			'')
				own_run_routes "$scenario" "$SHA"
				release_run_routes covered "$cut" success "$first"
				;;
			esac
			run "$SCRIPT" 7 "$SHA"
		else
			PR_JSON=$(jq -nc --arg h "$SHA" --arg b "$PLAN_SHA" --arg u "$PR_OPENER" --arg f "$fork" --arg base "$PR_BASE" '
				{number:5,state:"open",title:"release",user:{login:$u},body:"Refs #9",
				base:{sha:$b,ref:$base,repo:{full_name:"bassix/basic"}},
				head:{sha:$h,ref:"release/v3.7.0",repo:{full_name:$f}}}')
			if [ "$tool" = codex ]; then
				fresh_log
				COMMENTS='[]' REVIEWS='[]' setup_pr_api
				verdict "$approve"
				run "$SCRIPT" review-pr 5
			else
				COMMENTS='[]' REVIEWS='[]' setup
				if [ "$scenario" = valid ]; then
					run "$SCRIPT" release-assignment 5
					assert_rc 0 'Claude reads release before posting'
					assert_contains "$T_OUT" "Cut D: $cut. Inherited commits: 2" 'Claude receives cut and inherited count'
					assert_contains "$T_OUT" 'diff --git a/CHANGELOG.md' 'Claude gets release patch'
					assert_contains "$T_OUT" 'visible detail' 'Claude sees text after a NUL byte'
					assert_not_contains "$T_OUT" 'product.php' 'Claude skips inherited code'
				fi
				run "$SCRIPT" review-pr 5 "$SHA" APPROVED "$T_DIR/ok.md"
			fi
		fi
		PATH=$original_path
		assert_rc "$expected" "$tool release $scenario ($author, advanced develop)"
		[ -z "$reason" ] || assert_contains "$T_ERR" "$reason" "$scenario refusal names cause"
		if [ "$expected" != 0 ]; then
			assert_eq 0 "$(requests_matching "^POST .*/pulls/$number/(reviews|merge)$")" "$scenario does not publish"
		elif [ "$tool" = merge ]; then
			n=$(grep -n "^POST $R/pulls/7/merge\$" "$STUB_API_DIR/requests.log" | cut -d: -f1)
			assert_eq "merge Merge branch 'release/v3.7.0' $SHA" "$(jq -r '[.Do,.merge_title_field,.head_commit_id] | join(" ")' "$STUB_API_DIR/bodies/$n.json")" 'release merge title, style and head'
			jq -r .merge_message_field "$STUB_API_DIR/bodies/$n.json" >"$T_DIR/release-message"
			assert_contains "$T_DIR/release-message" 'Refs #2' 'release message includes the issue'
			assert_contains "$T_DIR/release-message" 'AI-Log: ai-log/20261024-185645-adam-claude-code.md' 'release message includes the log'
		elif [ "$tool" = codex ]; then
			prompt=$(grep -l 'Release review v3.7.0' "$AI_LOG_DIR"/*/*/*/*-claude-code-codex.md | head -n 1)
			assert_contains "$prompt" "Cut D: $cut. Inherited commits: 2" 'Codex receives cut and inherited count'
			assert_eq 0 "$(requests_matching 'pulls/5\.diff')" 'Codex never requests inherited diff'
		fi
		if [ "$scenario" = hidden ]; then git -C "$REPO" config --unset diff.ignoreSubmodules; fi
		if [ "$scenario" = behind ] || [ "$scenario" = moved ]; then
			git -C "$REPO" push -q -f origin "$main:refs/heads/main" || exit 1
		fi
	done
}
