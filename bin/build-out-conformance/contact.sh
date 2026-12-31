# shellcheck shell=bash
# Exercise the project extension points without copying the Contact pages or overriding their guards.
customise_contact() {
	set -e
	local pages=frontend/libs/project/pages
	grep -qF 'export const contactProviders: Provider[] = [];' "$pages/contact.ts" ||
		{ echo 'Contact: missing provider list' >&2; exit 1; }
	cp "$CONF/contact-fields.ts" "$pages/contact-fields.ts"
	mkdir -p "$pages/contact-reveal"
	cp "$CONF/contact-reveal.ts" "$pages/contact-reveal/contact-reveal.ts"
	cat >"$pages/contact.ts" <<'TS'
import { type Provider } from '@angular/core';
import { CONTACT_ATTACHMENTS, CONTACT_FORM_FIELDS, CONTACT_SIDEBAR } from '@basic/contexts/contact';

import { contactFields } from './contact-fields';
import { ProjectReveal } from './contact-reveal/contact-reveal';

export const contactProviders: Provider[] = [
  { provide: CONTACT_FORM_FIELDS, useValue: contactFields },
  { provide: CONTACT_ATTACHMENTS, useValue: { maxFiles: 3, maxBytes: 10 * 1024 * 1024, types: ['pdf'] } },
  { provide: CONTACT_SIDEBAR, useValue: { component: ProjectReveal, labelKey: 'projectReveal.heading' } },
];
TS
}

# A localized project page exercises PROJECT_PAGE_SLUGS + localizedRoutes without calling definePageSlugs in routes.ts (#2604).
customise_page() {
	set -e
	local project=frontend/libs/project
	local pages=$project/pages
	perl -0pi -e '
		$n += s{export const PROJECT_PAGE_SLUGS: Readonly<Record<string, PageSlugs>> = \{\};}
			{export const PROJECT_PAGE_SLUGS: Readonly<Record<string, PageSlugs>> = {\n  studio: {\n    en: \x27studio\x27,\n    de: \x27atelier\x27,\n    pl: \x27pracownia\x27,\n    fr: \x27atelier\x27,\n    es: \x27estudio\x27,\n    nl: \x27atelier\x27,\n    it: \x27bottega\x27,\n  },\n};};
		END { if ($n != 1) { warn "page-slugs.ts anchor missing\n"; exit 1 } }
	' "$pages/page-slugs.ts"
	perl -0pi -e '
		$n += s{(import \{ homePageDesignated, loadManagedPage, resolveHomePage \} from \x27\@basic/contexts/blog\x27;)}
			{$1\nimport { localizedRoutes } from \x27\@basic/contexts/website\x27;};
		$n += s{\n\];\s*\z}
			{\n  ...localizedRoutes(\x27studio\x27, {\n    loadComponent: () => import(\x27./start/start-page/start-page\x27).then(module => module.StartPage),\n    data: { seo: { titleKey: \x27studio.title\x27, descriptionKey: \x27studio.description\x27 } },\n  }),\n];\n};
		END { if ($n != 2) { warn "routes.ts anchor missing\n"; exit 1 } }
	' "$pages/routes.ts"
	perl -0pi -e '
		$n += s{(export const NAV_ITEMS\b(?:(?!export\b|\bconst\b).)*?=\s*\[[^\]]*\n)(\](?:\s+as\s+const|\s+satisfies\b[^;\n]*)?;)}
			{$1  { labelKey: \x27studio.title\x27, path: \x27studio\x27 },\n$2}s;
		END { if ($n != 1) { warn "site.ts anchor missing\n"; exit 1 } }
	' "$project/site.ts"
	local lang title description file tmp
	for lang in en de pl fr es nl it; do
		file="$project/i18n/$lang/pages.json"
		[ -f "$file" ] || continue
		case "$lang" in
			en) title='Studio'; description='Explore our studio, our craft and the projects currently in progress.' ;;
			de) title='Atelier'; description='Entdecken Sie unser Atelier, unsere Arbeitsweise und aktuelle Projekte.' ;;
			pl) title='Pracownia'; description='Zapraszamy do poznania naszej pracowni, metod pracy i bieżących projektów.' ;;
			fr) title='Atelier'; description='Découvrez notre atelier, notre démarche et les projets en cours.' ;;
			es) title='Estudio'; description='Conozca nuestro estudio, nuestro método de trabajo y los proyectos en curso.' ;;
			nl) title='Atelier'; description='Maak kennis met ons atelier, onze werkwijze en de lopende projecten.' ;;
			it) title='Bottega'; description='Scopra la nostra bottega, il nostro metodo di lavoro e i progetti in corso.' ;;
		esac
		tmp="$file.tmp"
		jq --indent 2 --arg title "$title" --arg description "$description" \
			'.studio = {title: $title, description: $description}' "$file" >"$tmp"
		mv "$tmp" "$file"
	done
	grep -q "localizedRoutes('studio'" "$pages/routes.ts"
	grep -q "labelKey: 'studio.title', path: 'studio'" "$project/site.ts"
	! grep -q 'definePageSlugs' "$pages/routes.ts" || { echo 'routes.ts must not call definePageSlugs' >&2; exit 1; }
}

# A component in a slot of the header: site.ts then loads Angular, and nothing that runs without it may load site.ts (#3037).
customise_claim() {
	set -e
	local project=frontend/libs/project
	mkdir -p "$project/header-claim"
	cat >"$project/header-claim/header-claim.ts" <<'TS'
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  selector: 'bx-project-header-claim',
  template: `<strong>{{ 'projectReveal.heading' | transloco }}</strong>`,
})
export class HeaderClaim {}
TS
	perl -0pi -e '
		$n += s{(import [^;]*\x27\@basic/templates\x27;\n)}{$1\nimport { HeaderClaim } from \x27./header-claim/header-claim\x27;\n};
		$n += s{^(\s*)(logo: \x27full\x27,)}{$1$2\n$1claim: HeaderClaim,}m;
		END { if ($n != 2) { warn "site.ts: anchor for the header claim missing\n"; exit 1 } }
	' "$project/site.ts"
}
