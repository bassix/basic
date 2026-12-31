<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\Term;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\RootCatalog;
use App\Core\Shared\Application\TreeRootStore;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeRoot;

/** The consumer is fixed here; request data cannot choose ownership, purpose or technical key. */
final readonly class TaxonomyRoots
{
    public const string CONSUMER = 'blog.taxonomy';
    public const string PURPOSE = 'taxonomy';
    private RootCatalog $catalog;

    public function __construct(TreeRootStore $store, Trees $trees, private MediaWriteLock $lock, LocalizedValues $localized = new LocalizedValues())
    {
        $this->catalog = new RootCatalog($store, $trees, self::CONSUMER, self::PURPOSE, Term::TREE, 'blog:taxonomy:', $localized);
    }

    /** @return list<TreeRoot> */
    public function roots(): array
    {
        return $this->catalog->roots();
    }
    public function require(string $key): TreeRoot
    {
        return $this->catalog->require($key);
    }

    /** @return array{revision: int, items: list<array{key: string, labels: array<string, string>, purpose: string, sortOrder: int, reserved: bool}>} */
    public function catalog(): array
    {
        return $this->catalog->catalog();
    }

    /** @param array<array-key, mixed> $body */
    public function save(?string $key, array $body): void
    {
        $this->lock->run(function () use ($key, $body): void { $this->catalog->save($key, $body); });
    }

    /** @param array<array-key, mixed> $body */
    public function reorder(array $body): void
    {
        $this->lock->run(function () use ($body): void { $this->catalog->reorder($body); });
    }
    public function removeDescriptor(string $key): void
    {
        $this->catalog->removeDescriptor($key);
    }

    /** @param array<array-key, mixed> $body */
    public function expected(array $body): int
    {
        return $this->catalog->expected($body);
    }
}
