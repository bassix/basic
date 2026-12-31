<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

/** A taxonomy identity; only categories reference generic tree nodes. */
class Term
{
    public const string DEFAULT_ID = '019a5ba0-0000-7000-8000-000000000001';
    public const string TREE = 'blog:categories';
    public const string INITIALIZED = 'blog-taxonomy-initialized-v1';

    public readonly ?string $nodeId;

    public function __construct(public readonly string $id, public readonly int $sortOrder = 0, public readonly TaxonomyType $kind = TaxonomyType::Category, public readonly bool $trashed = false)
    {
        BlogContent::uuid($id);
        $this->nodeId = TaxonomyType::Category === $kind ? $id : null;

        if ($sortOrder < 0 || $sortOrder > 32767) {
            throw new \InvalidArgumentException('Invalid category order.');
        }
    }
}
