<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

/**
 * Keys of the client for limits and records (R-95-12, R-95-17): HMAC-SHA256 with `APP_SECRET` of the normalized address
 * (IPv4 as is, IPv6 as its /64 prefix, an IPv4-mapped IPv6 address as its IPv4 address) or of the lowercase e-mail.
 * The plain address is neither stored nor logged; `hash()` is also the `ipHash` of a stored request.
 */
final readonly class ClientKey
{
    public function __construct(private string $secret)
    {
    }

    public function hash(string $client): string
    {
        return hash_hmac('sha256', 'client|' . $this->network($client), $this->secret);
    }

    public function emailKey(string $email): string
    {
        return hash_hmac('sha256', 'email|' . mb_strtolower(trim($email)), $this->secret);
    }

    public function network(string $client): string
    {
        $packed = inet_pton($client);

        if (false === $packed || 16 !== \strlen($packed)) {
            return $client;
        }

        return str_starts_with($packed, str_repeat("\0", 10) . "\xff\xff") ? (string) inet_ntop(substr($packed, 12)) : bin2hex(substr($packed, 0, 8)) . '/64';
    }
}
