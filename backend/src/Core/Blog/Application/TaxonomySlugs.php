<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\TermTranslation;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;

/** Plan collisions before confirmation, including children moved together to one parent. */
final readonly class TaxonomySlugs
{
    public function __construct(private TaxonomyRepository $taxonomy, private BlogRepository $blog, private SiteLanguages $languages = new SiteLanguages())
    {
    }

    /** @param list<TermTranslation> $rows
     * @return array{rows: list<TermTranslation>, changes: list<array{id: string, locale: string, slug: string, newSlug: string}>} */
    public function resolve(array $rows, ?string $deletingId = null): array
    {
        $hidden = $translations = [];

        foreach ($rows as $row) {
            if (!isset($translations[$row->kind->value])) {
                $translations[$row->kind->value] = $this->taxonomy->translations($row->kind);

                foreach ($this->blog->terms($row->kind) as $term) {
                    if ($term->trashed) {
                        $hidden[$term->id] = true;
                    }
                }
            }

            foreach ($translations[$row->kind->value] as $stored) {
                if ($stored->termId === $row->termId && $stored->locale === $row->locale && $stored->parentScope !== $row->parentScope && !$this->languages->allows($row->locale)) {
                    throw new Rejected(Rejection::NameConflict, members: ['locale' => $row->locale, 'pageId' => $row->termId]);
                }

                if ($stored->termId !== $row->termId && $stored->termId !== $deletingId && isset($hidden[$stored->termId]) && $stored->locale === $row->locale && $stored->parentScope === $row->parentScope && ($stored->slug === $row->slug || TagNames::key($stored->name) === TagNames::key($row->name))) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => 'translations.' . $row->locale, 'code' => 'trash']]);
                }
            }
        }
        $reserved = [];

        foreach ($rows as $row) {
            $reserved[$row->locale][$row->parentScope][$row->slug] = true;
        }
        $used = [];
        $resolved = [];
        $changes = [];

        foreach ($rows as $row) {
            $slug = $row->slug;

            if (isset($used[$row->locale][$row->parentScope][$slug]) || $this->taxonomy->slugUsed($row->kind, $row->locale, $row->parentScope, $slug, $row->termId, $deletingId)) {
                $suffix = 2;

                do {
                    $tail = '-' . $suffix++;
                    $slug = rtrim(substr($row->slug, 0, 160 - \strlen($tail)), '-') . $tail;
                } while (isset($used[$row->locale][$row->parentScope][$slug]) || isset($reserved[$row->locale][$row->parentScope][$slug]) || $this->taxonomy->slugUsed($row->kind, $row->locale, $row->parentScope, $slug, $row->termId, $deletingId));
                $changes[] = ['id' => $row->termId, 'locale' => $row->locale, 'slug' => $row->slug, 'newSlug' => $slug];
            }
            $used[$row->locale][$row->parentScope][$slug] = true;
            $resolved[] = new TermTranslation($row->id, $row->termId, $row->locale, $row->name, $slug, $row->kind, $row->parentScope);
        }

        return ['rows' => $resolved, 'changes' => $changes];
    }
}
