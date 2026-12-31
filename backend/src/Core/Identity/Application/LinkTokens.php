<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\LinkPurpose;

/**
 * The one token helper of invitations and password resets (decision 5 of #299, R-95-35, R-95-37): 256 random bits as
 * 43 URL-safe characters, stored only as `HMAC-SHA256("link|purpose|token", APP_SECRET)` in hex, so a stolen table yields
 * no usable link, a token of one purpose never matches a record of the other, and a lookup by hash reveals nothing by
 * its timing (nobody can compute the hash of a guess without the key). Input is checked for shape before it is hashed.
 * Rotating APP_SECRET invalidates every open link.
 */
final readonly class LinkTokens
{
    public const int LENGTH = 43;

    public function __construct(private string $secret)
    {
    }

    public function issue(LinkPurpose $purpose, \DateTimeImmutable $now): LinkToken
    {
        $raw = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');

        return new LinkToken($raw, $this->hash($purpose, $raw), $now->modify('+' . $purpose->lifetime() . ' seconds'));
    }

    /** The stored form of a submitted token, or null when the input cannot be a token at all. */
    public function hashOf(LinkPurpose $purpose, #[\SensitiveParameter] mixed $raw): ?string
    {
        return \is_string($raw) && 1 === preg_match('/^[A-Za-z0-9_-]{' . self::LENGTH . '}$/D', $raw) ? $this->hash($purpose, $raw) : null;
    }

    /** Constant-time comparison of a submitted token with a stored hash. */
    public function matches(LinkPurpose $purpose, #[\SensitiveParameter] mixed $raw, string $storedHash): bool
    {
        $hash = $this->hashOf($purpose, $raw);

        return null !== $hash && hash_equals($storedHash, $hash);
    }

    /**
     * What a record that sent no link stores in the place of a token hash: a keyed digest of the subject the request
     * named, bound to that one record. It is the hash of no token, so nothing redeems the record, and it lets a
     * later request be compared with it although the subject itself is not stored.
     */
    public function mark(LinkPurpose $purpose, string $recordId, string $subject): string
    {
        return hash_hmac('sha256', 'asked|' . $purpose->value . '|' . $recordId . '|' . $subject, $this->secret);
    }

    private function hash(LinkPurpose $purpose, #[\SensitiveParameter] string $raw): string
    {
        return hash_hmac('sha256', 'link|' . $purpose->value . '|' . $raw, $this->secret);
    }
}
