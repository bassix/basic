<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * The one way from the Markdown of a legal or privacy text to its HTML, for a page as for a check of what a page shows:
 * nobody else asks `MarkdownRenderer` about such a text.
 *
 * A comment that lost its end hides nothing (#3091). Markdown takes all below it as part of the comment, for a marker often
 * the rest of the page. Nobody can tell where it was meant to stop, so nothing is repaired: as long as one comment is
 * damaged, the text hides nothing and all its comments can be read, complete ones too.
 */
final readonly class LegalMarkdown
{
    /** A complete marker of ours alone on its line. */
    private const string MARKER = '~(*ANYCRLF)^<!-- /?(?:cookie-notice|section:[a-z][a-z0-9_-]*) -->$~m';

    public function __construct(private MarkdownRenderer $renderer, private MarkdownComments $comments)
    {
    }

    /** To be asked of the source as well, because what its markers enclose is taken out later. */
    public function isDamaged(string $source): bool
    {
        return $this->comments->hideText($source);
    }

    /**
     * @param bool $isDamaged what {@see isDamaged} said about the source of this text
     *
     * @return array{html: string, damagedComment: bool} safe HTML, and whether its comments are visible because one is damaged
     */
    public function render(string $markdown, bool $isDamaged = false): array
    {
        $isDamaged = $isDamaged || $this->comments->hideText($markdown);

        if ($isDamaged) {
            // The outer spaces keep the hyphens away from a number or an address, which would not be masked beside them.
            $markdown = strtr(preg_replace(self::MARKER, '', $markdown) ?? $markdown, ['<!--' => '< !-- ', '-->' => ' -->']);
        }

        return ['html' => $this->renderer->toSafeHtml($markdown), 'damagedComment' => $isDamaged];
    }
}
