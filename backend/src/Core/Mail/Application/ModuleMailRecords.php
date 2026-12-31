<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

interface ModuleMailRecords
{
    /**
     * Disclosure includes anonymized history.
     *
     * @param list<string> $kinds
     */
    public function exists(array $kinds): bool;

    /** @param list<string> $kinds */
    public function count(array $kinds): int;

    /**
     * @param list<string> $kinds
     *
     * @return iterable<string>
     */
    public function targets(array $kinds): iterable;

    /**
     * Forget the source record of an eligible intent, including its other deliveries.
     *
     * @param list<string> $kinds
     */
    public function forget(array $kinds, string $intentId): void;
}
