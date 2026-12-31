<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** A signed form token with Unix seconds for expiry and an independent 128-bit nonce (R-95-11). */
final readonly class FormToken
{
    public function __construct(public int $ts0, public int $ts, public string $nonce, public string $sig)
    {
    }

    /**
     * Strict parsing: none of the four keys gives null, otherwise all four must be plain strings (digits without
     * leading zeros, at most 16, for the times, 32 lowercase hex characters for the nonce, 64 for the signature); arrays and everything else are refused.
     *
     * @param array<array-key, mixed> $query
     */
    public static function fromQuery(array $query): ?self
    {
        if (!isset($query['ts0']) && !isset($query['ts']) && !isset($query['nonce']) && !isset($query['sig'])) {
            return null;
        }

        [$ts0, $ts, $nonce, $sig] = [$query['ts0'] ?? null, $query['ts'] ?? null, $query['nonce'] ?? null, $query['sig'] ?? null];

        if (!\is_string($ts0) || !\is_string($ts) || !\is_string($nonce) || !\is_string($sig)
            || 1 !== preg_match('/^[1-9]\d{0,15}$/D', $ts0) || 1 !== preg_match('/^[1-9]\d{0,15}$/D', $ts) || 1 !== preg_match('/^[0-9a-f]{32}$/D', $nonce) || 1 !== preg_match('/^[0-9a-f]{64}$/D', $sig)
        ) {
            throw new Rejected(Rejection::TokenInvalid);
        }

        return new self((int) $ts0, (int) $ts, $nonce, $sig);
    }
}
