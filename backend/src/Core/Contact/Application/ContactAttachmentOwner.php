<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Shared\Application\AntiSpam\ClientKey;

/**
 * The form session an upload belongs to: an HMAC of the form's `ts0` (kept across token refreshes) and the client network
 * (R-95-12). The upload token is the secret; this binding makes a token useless to another visitor who learned it.
 */
final readonly class ContactAttachmentOwner
{
    public function __construct(private ClientKey $keys, private string $secret)
    {
    }

    public function of(string $client, int $ts0): string
    {
        return hash_hmac('sha256', 'attachment-owner|' . $ts0 . '|' . $this->keys->hash($client), $this->secret);
    }
}
