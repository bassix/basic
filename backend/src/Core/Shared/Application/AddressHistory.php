<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Domain\PublicAddress;

/** Writers use their existing route lock and transaction; reads never create history. */
interface AddressHistory
{
    /** @param list<array{locale: string, path: string, owner: string, contentId: ?string}> $addresses */
    public function remember(string $scope, array $addresses): void;

    /** @param list<array{locale: string, path: string, owner: string, contentId: ?string}> $addresses */
    public function claim(string $scope, array $addresses): void;

    public function get(string $scope, string $locale, string $path): ?PublicAddress;
}
