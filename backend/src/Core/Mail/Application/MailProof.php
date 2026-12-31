<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/**
 * A mark that every mail carries and only this site can make. The id of a mail is derived from its occasion, its record and
 * its recipient (MailIntentId). For some mails a stranger can know all three: the id of a published comment is public, and
 * its notice goes to an address that is easy to guess. Without the mark an invented report could block that address (#2835).
 */
final readonly class MailProof
{
    public const string HEADER = 'X-Basic-Proof';

    public function __construct(private string $secret)
    {
    }

    public function of(string $intentId): string
    {
        return substr(hash_hmac('sha256', 'mail-proof|' . strtolower($intentId), $this->secret), 0, 32);
    }

    public function matches(string $intentId, ?string $proof): bool
    {
        return null !== $proof && hash_equals($this->of($intentId), $proof);
    }
}
