<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

interface PagePublication
{
    /** @return list<array<string, mixed>> */
    public function languages(string $id): array;

    /** @return array<string, mixed> */
    public function check(string $id, ?string $locale = null): array;

    /** @param array<array-key, mixed> $body
     * @return list<array<string, mixed>> */
    public function checks(array $body): array;

    /** @param array<array-key, mixed> $body
     * @return list<array<string, mixed>> */
    public function change(string $id, string $locale, array $body): array;
    public function promoteDue(): int;
}
