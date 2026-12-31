<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Transport;

use App\Core\Mail\Application\DnsResolver;

/**
 * Lookups through the system resolver. PHP has no per-call timeout, so the resolver options ask glibc for a 2 second,
 * single attempt (`RES_OPTIONS`; musl ignores it and uses its own short defaults). Records are capped in count and size.
 */
final class NativeDnsResolver implements DnsResolver
{
    private const int MAX_RECORDS = 10;
    private const int MAX_LENGTH = 1024;

    public function txt(string $name): ?array
    {
        $records = $this->lookup($name, DNS_TXT);

        return null === $records ? null : array_slice(array_map(static fn (array $row): string => substr(\is_string($row['txt'] ?? null) ? $row['txt'] : '', 0, self::MAX_LENGTH), $records), 0, self::MAX_RECORDS);
    }

    public function mx(string $name): ?array
    {
        $records = $this->lookup($name, DNS_MX);

        return null === $records ? null : array_slice(array_values(array_filter(array_map(static fn (array $row): string => substr(\is_string($row['target'] ?? null) ? $row['target'] : '', 0, 253), $records), static fn (string $target): bool => '' !== $target && '.' !== $target)), 0, self::MAX_RECORDS);
    }

    /** @return list<array<string,mixed>>|null */
    private function lookup(string $name, int $type): ?array
    {
        $previous = getenv('RES_OPTIONS');
        putenv('RES_OPTIONS=timeout:2 attempts:1');

        try {
            $records = @dns_get_record($name, $type);
        } finally {
            putenv(false === $previous ? 'RES_OPTIONS' : 'RES_OPTIONS=' . $previous);
        }

        return \is_array($records) ? $records : null;
    }
}
