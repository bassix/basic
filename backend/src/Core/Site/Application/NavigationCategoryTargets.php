<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Published cross-context read port; no posts, private counts or editor metadata. */
interface NavigationCategoryTargets
{
    /** @param list<string>|null $ids Selected public targets, or null for editor choices
     * @return list<array{id: string, labels: array<string, string>, paths: array<string, string>}> */
    public function entries(?array $ids = null): array;
}
