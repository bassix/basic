<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** Public addresses of pages and posts, the current one and those that redirect to it. */
interface AddressSource
{
    /** @return iterable<array{owner: string, locale: string, post: bool, current: ?string, former: list<string>}> paths without the language and without a leading slash */
    public function addresses(): iterable;
}
