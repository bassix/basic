<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/**
 * The contact placeholder of legal pages (R-95-06): an empty `<span class="bx-contact" data-kind="email"></span>`. Only
 * the kind appears, never a value or parts; the browser decodes the value from `GET /api/operator` after hydration
 * (R-95-03). After sanitizing, LegalContactRows may add the inert `data-whatsapp="true"` flag to a merged mobile row.
 * The placeholder engine puts an inert token into the Markdown and the span is created only after
 * sanitizing, so neither the template author nor the sanitizer allowlist can produce one: the token delimiters are
 * private-use characters that are removed from every template and value.
 */
final class ContactSpans
{
    public const string OPEN = "\u{E000}";

    public const string CLOSE = "\u{E001}";

    public static function token(ContactKind $kind): string
    {
        return self::OPEN . $kind->value . self::CLOSE;
    }

    /** Removes the token delimiters, so that text from templates and operator data can never form a token. */
    public static function neutralize(string $text): string
    {
        return str_replace([self::OPEN, self::CLOSE], '', $text);
    }

    public static function render(string $html): string
    {
        return preg_replace(
            '/' . self::OPEN . '(email|phone|mobile|whatsapp)' . self::CLOSE . '/u',
            '<span class="bx-contact" data-kind="$1"></span>',
            $html,
        ) ?? '';
    }
}
