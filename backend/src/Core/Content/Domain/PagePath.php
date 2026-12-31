<?php

declare(strict_types=1);

namespace App\Core\Content\Domain;

final readonly class PagePath
{
    public function __construct(public string $locale, public string $path, public bool $current = true, public ?string $pageId = null, public ?string $entryId = null)
    {
        if ((null === $pageId) === (null === $entryId) || '' === $pageId || '' === $entryId) {
            throw new \InvalidArgumentException('An address requires exactly one page or Structure entry owner.');
        }

        if (!\in_array($locale, ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], true) || \strlen($path) > 16384 || ('' !== $path && 1 !== preg_match('~^[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*$~D', $path))) {
            throw new \InvalidArgumentException('Invalid page path.');
        }
    }

    /** An empty page segment designates home, including below addressed groups (PO decision 7). */
    public static function compose(string $parent, string $slug, bool $page): string
    {
        return $page && '' === $slug ? '' : $parent . ('' !== $parent && '' !== $slug ? '/' : '') . $slug;
    }
}
