<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** An upload the policy or the content check refuses; `reason` is a fixed word, never input (413 `too_large`, 422 `invalid`). */
final class ContactAttachmentRefused extends \RuntimeException
{
    public const string TOO_LARGE = 'too_large';
    public const string INVALID = 'invalid';

    public function __construct(public readonly string $reason, ?\Throwable $previous = null)
    {
        parent::__construct('Attachment refused.', 0, $previous);
    }
}
