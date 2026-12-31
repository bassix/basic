<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\CreateTags;
use App\Core\Blog\Application\ReadTaxonomy;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Content\Application\EditorTaxonomy;

final readonly class ContentEditorTaxonomy implements EditorTaxonomy
{
    public function __construct(private BlogRepository $blog, private CreateTags $tags, private ReadTaxonomy $read)
    {
    }

    public function valid(array $ids, string $kind, array $previous = []): bool
    {
        $kind = TaxonomyType::from($kind);

        foreach ($ids as $id) {
            $term = $this->blog->term($id);

            if (!$term instanceof \App\Core\Blog\Domain\Term || $term->kind !== $kind || ($term->trashed && !\in_array($id, $previous, true))) {
                return false;
            }
        }

        return true;
    }

    public function paths(string $kind, string $locale): array
    {
        return $this->read->pathsForLocale($locale, 'tag' === $kind ? 'tags' : 'categories');
    }

    public function create(mixed $names, int $room): array
    {
        $plan = $this->tags->plan($this->tags->names($names, $room));

        foreach ($plan['created'] as $created) {
            $this->blog->saveTerm($created['term'], $created['rows']);
        }

        return $plan['ids'];
    }
}
