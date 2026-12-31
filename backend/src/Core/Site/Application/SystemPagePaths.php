<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Public website addresses shared by the mail footer and XML sitemap. */
final class SystemPagePaths
{
    /** Public route slugs from frontend/libs/core/i18n/src/legal-slugs.ts, checked by GetOperatorMailFooterTest. */
    private const array LEGAL_SLUGS = [
        'de' => ['legalNotice' => 'impressum', 'privacy' => 'datenschutz'],
        'en' => ['legalNotice' => 'legal-notice', 'privacy' => 'privacy'],
        'es' => ['legalNotice' => 'aviso-legal', 'privacy' => 'privacidad'],
        'fr' => ['legalNotice' => 'mentions-legales', 'privacy' => 'confidentialite'],
        'it' => ['legalNotice' => 'note-legali', 'privacy' => 'informativa-privacy'],
        'nl' => ['legalNotice' => 'juridische-informatie', 'privacy' => 'privacyverklaring'],
        'pl' => ['legalNotice' => 'nota-prawna', 'privacy' => 'polityka-prywatnosci'],
    ];

    /** @return array<string, string> */
    public static function forLocale(string $locale, bool $contact, bool $terms): array
    {
        $slugs = self::LEGAL_SLUGS[$locale] ?? [];

        if ($contact) {
            $slugs['contactForm'] = ['de' => 'kontakt', 'pl' => 'kontakt', 'es' => 'contacto', 'it' => 'contatti'][$locale] ?? 'contact';
        }

        if ($terms) {
            $slugs['terms'] = ['de' => 'agb', 'pl' => 'regulamin', 'fr' => 'conditions-generales', 'es' => 'condiciones', 'nl' => 'algemene-voorwaarden', 'it' => 'termini-e-condizioni'][$locale] ?? 'terms';
        }

        return array_map(static fn (string $slug): string => '/' . $locale . '/' . $slug, $slugs);
    }
}
