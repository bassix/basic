<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

final readonly class SentMailboxFolders
{
    /** @param list<string> $folders */
    public function __construct(public array $folders, public ?string $detectedSent, public ?bool $canAppend)
    {
    }
}
