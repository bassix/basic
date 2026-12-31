<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** Private working-copy boundary; saving never changes a published snapshot. */
interface PageEditor
{
    /** @return array<string, mixed> */
    public function page(string $id, ?string $copyParent = null): array;

    /** @return array<string, mixed> */
    public function content(string $id): array;

    /** @param array<string, mixed> $query
     * @return array<string, mixed> */
    public function picker(array $query): array;

    /** @param array<array-key, mixed> $body
     * @return array<string, mixed> */
    public function save(?string $id, array $body, ?string $copyOf = null): array;

    /** @param array<array-key, mixed> $body
     * @return list<array{blocks: list<array<string, mixed>>}> */
    public function preview(array $body): array;

    /** @return list<array<string, mixed>> */
    public function choices(): array;

    /** @param array<string,mixed> $query
     * @return array{items:list<array<string,mixed>>,total:int,page:int,pages:int,pageTypes:list<string>} */
    public function pageChoices(array $query): array;
}
