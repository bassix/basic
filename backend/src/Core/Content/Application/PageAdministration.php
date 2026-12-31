<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

interface PageAdministration
{
    /** @param array<string,mixed> $query
     * @return array{items:list<array<string,mixed>>,total:int,activeTotal:int,trashTotal:int,page:int,pages:int} */
    public function listing(array $query): array;

    /** @param array<array-key,mixed> $body
     * @return array<string,mixed> */
    public function change(string $id, string $action, array $body): array;

    /** @param array<array-key,mixed> $body
     * @return list<array<string,mixed>> */
    public function bulk(array $body): array;
}
