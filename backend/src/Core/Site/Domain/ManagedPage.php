<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

use App\Core\Shared\Domain\ComposedText;

/** Route identity is independent of content and appearances. `published` governs listings; Pages inherit content publication. */
class ManagedPage
{
    /** @var array<string, string> */
    public readonly array $labels;

    /** @param array<string, string> $labels
     * @param array<string, array{slug: string, automatic: bool}> $slugs
     * @param list<string> $members */
    public function __construct(public readonly string $id, public readonly string $ownerId, public readonly string $kind, array $labels, public readonly array $slugs, public readonly ?string $contentId, public readonly array $members = [], public readonly string $listing = 'blog', public readonly bool $published = false, public readonly int $version = 1, public readonly bool $includeSubListings = true)
    {
        $this->labels = array_map(ComposedText::of(...), $labels);

        foreach ([$id, $ownerId, ...$members, ...(null !== $contentId ? [$contentId] : [])] as $uuid) {
            if (1 !== preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D', $uuid)) {
                throw new \InvalidArgumentException('Invalid Page identity.');
            }
        }

        if (!\in_array($kind, ['page', 'listing'], true) || !\in_array($listing, ['blog', 'news'], true) || $version < 1 || [] === $labels || [] !== array_diff(array_keys($labels), Settings::LOCALES) || array_keys($labels) !== array_keys($slugs) || \count($members) > 1000 || \count($members) !== \count(array_unique($members))) {
            throw new \InvalidArgumentException('Invalid Page definition.');
        }

        foreach ($this->labels as $locale => $label) {
            $route = $slugs[$locale];

            if (!mb_check_encoding($label, 'UTF-8') || '' === trim($label) || max(mb_strlen($labels[$locale]), mb_strlen($label)) > 120 || 1 === preg_match('/[\p{Cc}\p{Cf}]/u', $label) || !\is_string($route['slug'] ?? null) || !\is_bool($route['automatic'] ?? null) || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $route['slug']) || \strlen($route['slug']) > 160) {
                throw new \InvalidArgumentException('Invalid localized Page name or URL.');
            }
        }
    }
}
