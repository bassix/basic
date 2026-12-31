<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** Read-only DNS lookups for the diagnostics; the caller passes only the configured sending domain and fixed labels. */
interface DnsResolver
{
    /** @return list<string>|null TXT strings, one per record; null when the lookup itself failed (timeout, SERVFAIL) */
    public function txt(string $name): ?array;

    /** @return list<string>|null MX targets; null when the lookup itself failed */
    public function mx(string $name): ?array;
}
