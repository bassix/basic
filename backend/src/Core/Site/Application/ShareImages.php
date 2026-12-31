<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Site's narrow media validation port. Reference writes share the media publication lease. */
interface ShareImages
{
    public function declared(string $key): bool;

    public function usable(string $key, string $locale): bool;

    /** @template T
     * @param callable(): T $write
     *
     * @return T */
    public function locked(callable $write): mixed;
}
