#!/bin/bash
# Writes the ai-log entry pair (prompt, answer) of one local-model run for tools that do not go through bin/ai-ollama.sh
# (ai-crew.py, ai-images), with the `tokens:` block of the Claude entries so the token chart counts them (#946).
# Usage: bin/lib/ollama-journal.sh <tool> <model> <input-tokens> <output-tokens> <duration-ms> <prompt-file> <answer-file>
set -u
. "$(dirname "$0")/common.sh"
. "$BASIC_ROOT/bin/lib/journal.sh"
[ $# -eq 7 ] || die 'Usage: ollama-journal.sh <tool> <model> <input> <output> <duration-ms> <prompt-file> <answer-file>'
tool=$1 model=$2 tin=$3 tout=$4 ms=$5 prompt=$6 answer=$7
for n in "$tin" "$tout" "$ms"; do case "$n" in '' | *[!0-9]*) die "not a number: $n" ;; esac; done
peer=$(sanitize_name "${AI_LOG_PEER:-claude-code}")
session="ollama-$(now_epoch)-$$"
journal_reset
J_AGENT=ollama J_SENDER=${peer:-claude-code} J_RECIPIENT=ollama J_EVENT=prompt J_SESSION=$session J_TURN=1
J_MODEL=$(sanitize_id "$model") J_EXTRA="role: $tool"
journal_write "$prompt" || die 'prompt entry not written'
asked=$JOURNAL_FILE
journal_reset
J_AGENT=ollama J_SENDER=ollama J_RECIPIENT=${peer:-claude-code} J_EVENT=answer J_SESSION=$session J_TURN=1
J_ANSWERS=${asked#ai-log/} J_MODEL=$(sanitize_id "$model")
J_EXTRA="role: $tool"$'\n'"tokens:"$'\n'"  input: $tin"$'\n'"  output: $tout"$'\n'"  cache_read: 0"$'\n'"  duration_ms: $ms"
journal_write "$answer" || die 'answer entry not written'
