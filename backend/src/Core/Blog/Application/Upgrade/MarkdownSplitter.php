<?php

declare(strict_types=1);

namespace App\Core\Blog\Application\Upgrade;

/**
 * Splits a Markdown body into consecutive chunks of at most `$limit` characters (R-32-83): at the last heading or
 * paragraph break before the limit that is not inside a fenced code block and does not cut a heading from its text, else at the last line break, else at the
 * limit. Nothing is trimmed or dropped: the chunks joined are the body.
 */
final class MarkdownSplitter
{
    /** @return list<string> */
    public static function split(string $markdown, int $limit): array
    {
        $chunks = [];

        while (mb_strlen($markdown) > $limit) {
            $cut = self::cut(mb_substr($markdown, 0, $limit), $limit);
            $chunks[] = mb_substr($markdown, 0, $cut);
            $markdown = mb_substr($markdown, $cut);
        }

        return [...$chunks, $markdown];
    }

    private static function cut(string $window, int $limit): int
    {
        $lines = preg_split('/(?<=\n)/u', $window, -1, \PREG_SPLIT_NO_EMPTY);
        $offset = 0;
        $fence = false;
        $blank = false;
        $afterHeading = false;
        $best = 0;
        $lineBreak = 0;

        foreach (false === $lines ? [] : $lines as $line) {
            if ($offset > 0) {
                $lineBreak = $offset;

                if (!$fence && (($blank && !$afterHeading) || 1 === preg_match('/^#{1,6}[ \t]/', $line))) {
                    $best = $offset;
                }
            }
            $text = trim($line);

            if (1 === preg_match('/^(```|~~~)/', $text)) {
                $fence = !$fence;
            }
            $afterHeading = '' === $text ? $afterHeading : 1 === preg_match('/^#{1,6}[ \t]/', $line);
            $blank = '' === $text;
            $offset += mb_strlen($line);
        }

        return $best > 0 ? $best : ($lineBreak > 0 ? $lineBreak : $limit);
    }
}
