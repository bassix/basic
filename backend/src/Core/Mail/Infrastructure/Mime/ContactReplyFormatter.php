<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Mime;

/** Presents contact reply text without interpreting it as HTML or Markdown. */
final class ContactReplyFormatter
{
    private const int MAX_VISUAL_DEPTH = 8;

    /** @return array{html: list<array{quoted: bool, lines: list<string>, displayLines: list<string>, depth: int, quoteDepth: int}>, text: string} */
    public function format(string $message): array
    {
        $lines = explode("\n", str_replace(["\r\n", "\r"], "\n", $message));
        $blocks = [];
        $current = null;

        foreach ($lines as $line) {
            preg_match('/^\s*(>+)(?: ?)(.*)$/u', $line, $match);
            $quoted = isset($match[1]);
            $quoteDepth = $quoted ? mb_strlen($match[1]) : 0;
            $depth = min($quoteDepth, self::MAX_VISUAL_DEPTH);
            $content = $quoted ? $match[2] : $line;
            $displayContent = $content;

            if ($quoted && $quoteDepth > self::MAX_VISUAL_DEPTH) {
                $displayContent = str_repeat('>', $quoteDepth - self::MAX_VISUAL_DEPTH) . ('' === $content ? '' : ' ' . $content);
            }

            if (null === $current || $current['quoted'] !== $quoted || ($quoted && $current['quoteDepth'] !== $quoteDepth)) {
                $current = ['quoted' => $quoted, 'lines' => [], 'displayLines' => [], 'depth' => $depth, 'quoteDepth' => $quoteDepth];
                $blocks[] = $current;
            }
            $current['lines'][] = $content;
            $current['displayLines'][] = $displayContent;
            $blocks[array_key_last($blocks)] = $current;
        }

        $plain = [];

        foreach ($blocks as $block) {
            $text = implode("\n", $block['lines']);
            $plain[] = $block['quoted'] ? $this->wrapQuoted($block['lines'], $block['quoteDepth']) : $text;
        }

        return ['html' => $blocks, 'text' => implode("\n", $plain)];
    }

    /** @param list<string> $lines */
    private function wrapQuoted(array $lines, int $depth): string
    {
        $result = [];
        $prefix = str_repeat('>', $depth);

        foreach ($lines as $line) {
            if ('' === trim($line)) {
                $result[] = $prefix;

                continue;
            }

            // A prefix that fills the target width must not be repeated for every word.
            if ($depth >= 75) {
                $result[] = $prefix . ' ' . $line;

                continue;
            }
            $parts = preg_split('/(\s+)/u', $line, -1, \PREG_SPLIT_DELIM_CAPTURE|\PREG_SPLIT_NO_EMPTY);

            if (false === $parts) {
                throw new \InvalidArgumentException('The quoted reply must contain valid Unicode text.');
            }
            $wrapped = $prefix . ' ';

            foreach ($parts as $index => $part) {
                if (1 === preg_match('/^\s+$/u', $part)) {
                    $next = $parts[$index + 1] ?? '';

                    if ('' !== $next && mb_strlen($wrapped . $part . $next) > 76 && $wrapped !== $prefix . ' ') {
                        $result[] = rtrim($wrapped);
                        $wrapped = $prefix . ' ';
                    } else {
                        $wrapped .= $part;
                    }

                    continue;
                }

                if (mb_strlen($wrapped . $part) > 76 && $wrapped !== $prefix . ' ') {
                    $result[] = rtrim($wrapped);
                    $wrapped = $prefix . ' ';
                }
                $wrapped .= $part;
            }
            $result[] = rtrim($wrapped);
        }

        return implode("\n", $result);
    }
}
