#!/bin/bash
# Add the smallest locale/legal variation to the existing acme-shop profile; all its other contracts remain exercised.
# CONFORMANCE_SECOND_LOCALE=en offers English behind German. The admin journeys of every complete run run that way:
# only a site that offers English without beginning with it shows a test that relies on an English browser (#3051).
customise_german_legal() {
	local file locales="de" offered="['de']"
	if [ "${CONFORMANCE_SECOND_LOCALE:-}" = en ]; then
		locales="de en" offered="['de', 'en']"
	fi
	OFFERED=$offered perl -pi -e 's/^(export const SITE_LOCALES[^=]*= ).*$/${1}$ENV{OFFERED};/' frontend/libs/project/site.ts
	perl -pi -e "s/^(export const SITE_DEFAULT_LOCALE[^=]*= ).*\$/\${1}'de';/" frontend/libs/project/site.ts
	OFFERED=$offered perl -pi -e 's/^(    app.locales:).*/$1 $ENV{OFFERED}/' backend/config/project/services.yaml
	for file in frontend/libs/project/i18n/*; do
		[ -d "$file" ] || continue
		case " $locales " in *" $(basename "$file") "*) ;; *) rm -rf "$file" ;; esac
	done
	for file in fixtures/project/acme-shop/content/*.md; do
		case " $locales " in *" $(basename "${file%.md}" | sed 's/.*\.//') "*) ;; *) rm "$file" ;; esac
	done
	file=fixtures/project/acme-shop/set.json
	jq --arg locales "$locales" 'walk(if type == "object" and has("labels") then .labels |= with_entries(select(.key | IN($locales | split(" ")[]))) else . end)' "$file" >"$file.new"
	mv "$file.new" "$file"
	mkdir -p content/project/legal/de backend/tests/Project/Conformance
	cp "$CONF"/legal/de/*.md content/project/legal/de/
	cp "$CONF/ProjectLegalTest.php" backend/tests/Project/Conformance/
}

# The options an inherited browser test must not take for granted (#2716): a button with its own label and a query replaces
# the menu entry "Contact", and the Blog of the project has its own name and address (/de/werkstatt). The browser tests run
# in this profile only, every night. The seeded Blog stays hidden and withdrawn, as in the other profile.
customise_header_and_blog() {
	local site=frontend/libs/project/site.ts set=fixtures/project/acme-shop/set.json texts=frontend/libs/project/i18n/de/pages.json
	perl -pi -e "s/^(\s*)(logo: 'full',)/\$1\$2\n\$1cta: { labelKey: 'projectHeader.enquiry', path: 'contact', query: { topic: 'quote' }, replacesEntry: true },/" "$site"
	grep -q "path: 'contact', query: { topic: 'quote' }, replacesEntry: true }," "$site" ||
		{ echo 'site.ts: the header options have no logo line for the button' >&2; return 1; }
	jq '.projectHeader = {enquiry: "Projekt anfragen"}' "$texts" >"$texts.new" || return 1
	mv "$texts.new" "$texts"
	jq '.header += [{id: "werkstatt", type: "listing", listing: "blog", labels: {de: "Werkstatt"}}]' "$set" >"$set.new" || return 1
	mv "$set.new" "$set"
	[ -d frontend/libs/project/i18n/en ] || return 0
	texts=frontend/libs/project/i18n/en/pages.json
	jq '.projectHeader = {enquiry: "Request a project"}' "$texts" >"$texts.new" || return 1
	mv "$texts.new" "$texts"
	jq '.header[-1].labels.en = "Workshop"' "$set" >"$set.new" || return 1
	mv "$set.new" "$set"
}
