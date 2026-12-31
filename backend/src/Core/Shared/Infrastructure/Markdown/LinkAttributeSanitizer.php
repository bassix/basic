<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use Symfony\Component\HtmlSanitizer\HtmlSanitizerConfig;
use Symfony\Component\HtmlSanitizer\Visitor\AttributeSanitizer\AttributeSanitizerInterface;

/**
 * The narrow gate for links in managed content (R-95-70). `href` is either a site-relative path (one leading `/`,
 * never `//host`, never a backslash, no whitespace or control character) or an `https://` URL; every other value
 * (`javascript:`, `data:`, `mailto:`, protocol-relative, `foo/bar`) is dropped. The built-in URL sanitizer still runs
 * after this one, so a scheme cannot pass by being listed in one place only. `class` on a link is a button style from a
 * fixed list; any other class value is dropped, so content cannot borrow classes of the application.
 */
final class LinkAttributeSanitizer implements AttributeSanitizerInterface
{
    /** The class values that mark a link as a button; `ButtonLinkExtension` writes exactly these. */
    public const array BUTTON_CLASSES = ['bx-button', 'bx-button bx-button-secondary'];

    public function getSupportedElements(): array
    {
        return ['a'];
    }

    public function getSupportedAttributes(): array
    {
        return ['href', 'class'];
    }

    public function sanitizeAttribute(string $element, string $attribute, string $value, HtmlSanitizerConfig $config): ?string
    {
        if ('class' === $attribute) {
            return \in_array($value, self::BUTTON_CLASSES, true) ? $value : null;
        }

        return self::safeUrl($value) ? $value : null;
    }

    public static function safeUrl(string $value): bool
    {
        return 1 === preg_match('~\A/(?![/\\\\])[^\s\\\\\x00-\x1f\x7f]*\z~', $value) || 1 === preg_match('~\Ahttps://[^\s\\\\\x00-\x1f\x7f]+\z~i', $value);
    }
}
