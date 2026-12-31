<?php

declare(strict_types=1);

namespace App\Core\Content\Domain;

final readonly class Page
{
    /** @param non-empty-list<PageTranslation> $translations
     * @param list<PageContent> $contents
     * @param list<string> $members
     * @param list<string> $accessGroups */
    public function __construct(public string $id, public string $entryId, public array $translations, public array $contents = [], public int $version = 1, public string $type = 'page', public bool $trashed = false, public ?\DateTimeImmutable $visibleFrom = null, public ?\DateTimeImmutable $visibleUntil = null, public ?string $teaserMediaId = null, public ?\DateTimeImmutable $publishedAt = null, public string $access = 'everyone', public array $accessGroups = [], public ?string $listingType = null, public array $members = [], public bool $includeSubListings = true)
    {
        if (1 !== preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/D', $id) || 1 !== preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/D', $entryId) || !\in_array($type, ['page', 'post', 'listing'], true) || $version < 1 || [] === $translations || !array_is_list($translations) || !array_is_list($contents) || \count($translations) > 7 || \count($contents) > 20 || \count(array_unique(array_column($translations, 'locale'))) !== \count($translations) || \count(array_unique(array_column($contents, 'contentId'))) !== \count($contents)) {
            throw new \InvalidArgumentException('Invalid page.');
        }

        if (('post' === $type && 1 !== \count($contents)) || ('listing' === $type && !\in_array($listingType, ['blog', 'news'], true)) || \count($members) > 1000 || !array_is_list($members) || \count(array_unique($members)) !== \count($members)) {
            throw new \InvalidArgumentException('Invalid page type properties.');
        }

        foreach ($contents as $position => $content) {
            if ($position !== $content->position) {
                throw new \InvalidArgumentException('Page content positions must be dense.');
            }
        }

        if ($visibleFrom instanceof \DateTimeImmutable && $visibleUntil instanceof \DateTimeImmutable && $visibleUntil <= $visibleFrom) {
            throw new \InvalidArgumentException('Invalid page visibility period.');
        }
    }
}
