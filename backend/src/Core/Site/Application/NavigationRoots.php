<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\RootCatalog;
use App\Core\Shared\Application\TreeRootStore;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeRoot;
use App\Core\Site\Domain\NavigationEntry;

/** The consumer is fixed here; request data cannot choose ownership, purpose or technical key. */
final readonly class NavigationRoots
{
    public const string CONSUMER = 'site.navigation';
    public const string PURPOSE = 'navigation';
    private RootCatalog $catalog;

    public function __construct(TreeRootStore $store, Trees $trees, LocalizedValues $localized = new LocalizedValues())
    {
        $this->catalog = new RootCatalog($store, $trees, self::CONSUMER, self::PURPOSE, NavigationEntry::TREE, 'nav:custom:', $localized);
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
        $catalog = $this->catalog->catalog();

        foreach ($catalog['items'] as &$item) {
            if ('nav:footer' === $item['key']) {
                $item['reserved'] = true;
            }
        }

        return $catalog;
    }

    /** @param array<array-key, mixed> $body */
    public function save(?string $key, array $body): void
    {
        $this->catalog->save($key, $body);
    }

    /** @param array<array-key, mixed> $body */
    public function reorder(array $body): void
    {
        $this->catalog->reorder($body);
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
