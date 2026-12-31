<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

/** Preserve Markdown, including separators, across the text block's 20,000-character boundary. */
final class FixtureTextBlocks
{
    /** @param array<string,string> $bodies
     * @return list<array{type:string,translations:array<string,array{body:string}>}> */
    public static function fromBodies(array $bodies): array
    {
        $blocks = [];

        foreach ($bodies as $locale => $body) {
            $index = 0;

            do {
                $length = min(20000, mb_strlen($body));

                if ($length < mb_strlen($body)) {
                    $boundary = mb_strrpos(mb_substr($body, 0, $length), "\n\n");

                    if (false !== $boundary && $boundary > 0) {
                        $length = $boundary + 2;
                    }
                }
                $blocks[$index] ??= ['type' => 'text', 'translations' => []];
                $blocks[$index]['translations'][$locale] = ['body' => mb_substr($body, 0, $length)];
                $body = mb_substr($body, $length);
                ++$index;
            } while ('' !== $body);
        }

        return array_values($blocks);
    }
}
