<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

class TermTranslation
{
    public readonly string $name;

    public function __construct(
        public readonly string $id,
        public readonly string $termId,
        public readonly string $locale,
        string $name,
        public readonly string $slug,
        public readonly TaxonomyType $kind = TaxonomyType::Category,
        public readonly string $parentScope = 'root',
    ) {
        BlogContent::uuid($id);
        BlogContent::uuid($termId);
        BlogContent::translation($locale, $slug);
        $this->name = BlogContent::displayText($name, 100);

        if ('root' !== $parentScope) {
            BlogContent::uuid($parentScope);
        }

        if (TaxonomyType::Tag === $kind && 'root' !== $parentScope) {
            throw new \InvalidArgumentException('Tags have no parent.');
        }
    }
}
