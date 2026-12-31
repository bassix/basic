<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Markdown;

use App\Core\Shared\Application\MarkdownComments;
use League\CommonMark\Parser\MarkdownParser;
use League\CommonMark\Renderer\HtmlRenderer;

/** Looks at what the renderer makes of a text before its sanitizer: there `<!--` is still a comment, and signs that are only text are escaped. */
final readonly class CommonMarkComments implements MarkdownComments
{
    /** For a browser an opening within a tag, a `<!…>` or a `<?…>` is part of it, up to the `>`. */
    private const string TAG_OR_OPENING = '~<!--|<(?:[?!]|/(?![a-z]))[^>]*+>|</?[a-z](?:=\s*+(?:"[^"]*+"|\'[^\']*+\')|[^>])*+>~i';

    public function hideText(string $markdown): bool
    {
        $markdown = InlineContactMasker::neutralize($markdown);

        if (!str_contains($markdown, '<!--')) {
            return false;
        }
        $environment = ContentMarkdownEnvironment::create();
        $html = new HtmlRenderer($environment)->renderDocument(new MarkdownParser($environment)->parse($markdown))->getContent();
        $from = 0;

        while (true) {
            $read = preg_match(self::TAG_OR_OPENING, $html, $found, \PREG_OFFSET_CAPTURE, $from);

            if (1 !== $read) {
                // False for a tag too long to be read: rather all comments visible than a text hidden.
                return false === $read;
            }
            [$signs, $place] = $found[0];
            $from = $place + \strlen($signs);

            if ('<!--' === $signs) {
                // `<!-->` and `<!--->` are whole comments: the end may share its signs with the opening.
                $end = strpos($html, '-->', $place + 2);
                $next = strpos($html, '<!--', $from);

                if (false === $end || (false !== $next && $next < $end)) {
                    return true;
                }
                $from = $end + 3;
            }
        }
    }
}
