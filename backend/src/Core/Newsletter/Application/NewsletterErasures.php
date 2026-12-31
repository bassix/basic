<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

/** The only trace of an erased subscriber (R-30-24, decision 9): an HMAC of the address, so an import never silently re-adds the person. */
interface NewsletterErasures
{
    public function remember(string $addressHash, \DateTimeImmutable $at): void;

    public function has(string $addressHash): bool;

    /** Only a fresh double opt-in may lift the import block of this address. */
    public function forget(string $addressHash): void;
}
