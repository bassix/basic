function clean(v) {
	gsub(/[^A-Za-z0-9._:-]/, "", v)
	return v
}
function agent(v) {
	sub(/ *\(.*$/, "", v)
	gsub(/^ +| +$/, "", v)
	v = tolower(v)
	if (v ~ /^[a-z0-9][a-z0-9-]*$/) return v
	return ""
}
function take(s) {
	if (match(s, /^(adam|claude-code|codex|ollama|subagent-[a-z0-9]+)/)) return substr(s, 1, RLENGTH)
	return ""
}
function flush(   rest, tok) {
	if (!valid || yaml != 2) return
	if (from == "" || to == "") {
		rest = substr(name, 17)
		sub(/\.md$/, "", rest)
		from = take(rest)
		rest = substr(rest, length(from) + 2)
		to = take(rest)
	}
	tok = "null"
	if (has_tok) {
		tok = sprintf("{\"input\":%s,\"output\":%s,\"cache_read\":%s,\"cache_creation\":%s,\"total\":%s}", \
			t_in, t_out, t_cr, t_cc, t_total)
	}
	printf("{\"file\":\"%s\",\"stamp\":\"%s\",\"sender\":\"%s\",\"recipient\":\"%s\",\"session\":\"%s\"," \
		"\"issue\":\"%s\",\"event\":\"%s\",\"role\":\"%s\",\"verdict\":\"%s\",\"round\":\"%s\",\"tok\":%s}\n", \
		clean(name), substr(name, 1, 15), from, to, session, issue, event, role, verdict, round, tok)
}
FNR == 1 {
	flush()
	name = FILENAME
	sub(/.*\//, "", name)
	valid = (name ~ /^[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]-/)
	yaml = 0; in_tok = 0; has_tok = 0
	session = ""; issue = ""; event = ""; role = ""; verdict = ""; round = ""
	t_in = "null"; t_out = "null"; t_cr = "null"; t_cc = "null"; t_total = "null"
	from = ""; to = ""
	if (split($0, head, " · ") >= 2 && split(head[2], pair, " → ") >= 2) {
		from = agent(pair[1])
		to = agent(pair[2])
	}
}
yaml == 0 && FNR <= 5 && $0 == "```yaml" { yaml = 1; next }
yaml == 1 {
	if ($0 == "```") { yaml = 2; next }
	if ($0 ~ /^[A-Za-z_]+:/) {
		key = $0; sub(/:.*$/, "", key)
		val = $0; sub(/^[^:]*: */, "", val); gsub(/["' ]/, "", val)
		in_tok = (key == "tokens")
		if (key == "tokens") has_tok = 1
		else if (key == "session") session = clean(val)
		else if (key == "issue") issue = clean(val)
		else if (key == "event") event = clean(val)
		else if (key == "role") role = clean(val)
		else if (key == "verdict") verdict = clean(val)
		else if (key == "round") round = clean(val)
	} else if (in_tok && $0 ~ /^[ \t]+[a-z_]+:/) {
		key = $0; sub(/^[ \t]+/, "", key); sub(/:.*$/, "", key)
		val = $0; sub(/^[^:]*: */, "", val); gsub(/ /, "", val)
		if (val ~ /^[0-9]+$/) {
			if (key == "input") t_in = val
			else if (key == "output") t_out = val
			else if (key == "cache_read") t_cr = val
			else if (key == "cache_creation") t_cc = val
			else if (key == "total") t_total = val
		}
	} else {
		# Journal headers have consecutive fields. Never resume parsing in the message.
		yaml = -1
	}
	next
}
END { flush() }
