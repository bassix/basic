<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

/** Only a valid link bearer may read its target; no account or permission data accompanies it. */
final readonly class EmailChangeTarget
{
    public function __construct(public string $newEmail)
    {
    }
}
