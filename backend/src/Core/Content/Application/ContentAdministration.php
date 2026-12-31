<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

interface ContentAdministration
{
    /** @param array<array-key,mixed> $body
     * @return array{id:string,version:int} */
    public function save(?string $id, array $body, bool $copy = false): array;

    /** @param array<string,mixed> $body
     * @return array<string,mixed> */
    public function change(string $id, string $action, array $body): array;

    /** @param array<string,mixed> $body
     * @return list<array<string,mixed>> */
    public function bulk(array $body): array;

    /** @return array<string,mixed> */
    public function check(string $id): array;
}
