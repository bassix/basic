<?php

declare(strict_types=1);

namespace App\Core\Shared\Module;

/** A named block in each locale's privacy.md, also recognised in revisions and previews. */
final readonly class PrivacySection
{
    public function __construct(public string $id)
    {
        if (1 !== preg_match('/^[a-z][a-z0-9_-]*$/D', $id)) {
            throw new \InvalidArgumentException('Invalid privacy section id.');
        }
    }

    public function start(): string
    {
        return '<!-- section:' . $this->id . ' -->';
    }

    public function presentIn(string $markdown): bool
    {
        return 1 === preg_match(self::pattern([$this->id]), $markdown, $matches) && '' !== trim($matches[2]);
    }

    /**
     * Match once in source order. A revision can contain nested markers inside a visible block. A marker that lost its end
     * would take the text up to another section with it, so `GetLegalPage` alone calls this and looks for one (#3091).
     *
     * @param array<string, bool> $visible
     */
    public static function apply(string $markdown, array $visible): string
    {
        if ([] === $visible) {
            return $markdown;
        }

        return preg_replace_callback(
            self::pattern(array_keys($visible)),
            static fn (array $match): string => $visible[$match[1]] ? $match[2] : '',
            $markdown,
        ) ?? $markdown;
    }

    /** @param list<string> $ids */
    private static function pattern(array $ids): string
    {
        $names = array_map(static fn (string $id): string => preg_quote($id, '~'), $ids);

        return '~<!-- section:(' . implode('|', $names) . ') -->(.*?)<!-- /section:\1 -->~s';
    }
}
