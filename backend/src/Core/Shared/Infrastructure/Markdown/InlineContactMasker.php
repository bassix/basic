<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use App\Core\Shared\Domain\ContentContacts;
use App\Core\Shared\Domain\MaskedContact;
use Symfony\Component\HtmlSanitizer\Parser\NativeParser;

/** Inert tokens first, trusted spans only AFTER sanitizing, as for legal-page ContactSpans (R-95-05a). */
final class InlineContactMasker
{
    private const string OPEN = "\u{E002}";
    private const string CLOSE = "\u{E003}";

    /** @var array<string, string> */
    private array $spans = [];

    public static function neutralize(string $source): string
    {
        // CommonMark also decodes numeric entities in text and destinations before the trusted-token pass.
        return preg_replace('/&(?:\#0*5734[67]|\#x0*e00[23]);?/i', '', str_replace([self::OPEN, self::CLOSE], '', $source)) ?? '';
    }

    /** Inspect the rendered DOM with the sanitizer's HTML5 parser, never a text regex over markup. */
    public function maskHtml(string $html): string
    {
        $body = new NativeParser()->parse($html);

        if (!$body instanceof \Dom\Element) {
            return '';
        }
        $this->maskChildren($body);

        return $body->innerHTML;
    }

    public function render(string $safeHtml): string
    {
        return strtr($safeHtml, $this->spans);
    }

    private function maskChildren(\Dom\Element $parent, bool $code = false, bool $link = false): void
    {
        $code = $code || \in_array($parent->localName, ['pre', 'code'], true);
        $link = $link || 'a' === $parent->localName;

        foreach (iterator_to_array($parent->attributes) as $attribute) {
            // Tokens belong only in trusted text, never in attributes after HTML entity decoding.
            $parent->setAttribute($attribute->name, self::neutralize($attribute->value));
        }

        if (!$code && 'a' === $parent->localName && 1 === preg_match('/^(mailto|tel):(.+)$/i', trim($parent->getAttribute('href') ?? ''), $target)) {
            $kind = 'mailto' === strtolower($target[1]) ? 'email' : 'phone';
            $value = rawurldecode(explode('?', $target[2], 2)[0]);
            $parent->replaceWith($this->token($kind, $value));

            return;
        }

        foreach (iterator_to_array($parent->childNodes) as $child) {
            if ($child instanceof \Dom\Text && !$code) {
                // Ordinary links omit contact labels to avoid nested anchors after hydration.
                $text = $child->textContent ?? '';
                $child->textContent = $link ? ContentContacts::omit($text) : ContentContacts::replace($text, $this->token(...));
            } elseif ($child instanceof \Dom\Element) {
                $this->maskChildren($child, $code, $link);
            }
        }
    }

    private function token(string $kind, string $value): string
    {
        if ('' === $value || !mb_check_encoding($value, 'UTF-8')) {
            return '';
        }
        $token = self::OPEN . \count($this->spans) . self::CLOSE;
        $parts = implode(',', MaskedContact::fromValue($kind, $value)->parts);
        $this->spans[$token] = '<span class="bx-contact" data-kind="' . $kind . '" data-parts="' . $parts . '"></span>';

        return $token;
    }
}
