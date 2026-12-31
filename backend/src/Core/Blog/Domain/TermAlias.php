<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

/** Historical paths resolve directly to a live taxonomy identity: tag merges may change language, tag slug renames may not. */
class TermAlias
{
    public readonly string $id;

    public function __construct(public readonly string $termId, public readonly string $locale, public readonly string $path, public readonly string $sourceType = 'path')
    {
        BlogContent::uuid($termId);

        if (!\in_array($locale, BlogContent::LOCALES, true) || !\in_array($sourceType, ['flat', 'path', 'tag', 'slug'], true) || 1 !== preg_match('#^[a-z0-9]+(?:[-/][a-z0-9]+)*$#D', $path)) {
            throw new \InvalidArgumentException('Invalid category alias.');
        }
        $this->id = hash('sha256', $sourceType . ':' . $locale . ':' . $path);
    }
}
