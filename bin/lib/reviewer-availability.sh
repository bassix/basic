# shellcheck shell=bash
# Explicit provider markers only; generic errors/refusals do not imply unavailability.
flow_unavailable() {
	# Reject verdicts and guard/error mixtures before exact provider-only messages.
	grep -Eiq '^(APPROVED|REQUEST_CHANGES|Blocker IDs:)|guard refusal|author check|same model|Traceback|SyntaxError' "$@" && return 1
	awk '
		NF {
			line = tolower($0); sub(/^error: /, "", line)
			if (line ~ /^(reviewer_unavailable:|api (refusal|refused):|usage[ _-]*limit([ :.]|$)|rate[ _-]*limit([ :.]|$)|quota exceeded([ :.]|$)|you.ve hit your (weekly|usage) limit([ .]|$))/) seen = 1
			else invalid = 1
		}
		END { exit !(seen && !invalid) }
	' "$@"
}
