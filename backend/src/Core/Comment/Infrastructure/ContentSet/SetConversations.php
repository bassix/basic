<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\ContentSet;

use App\Core\Shared\Application\SetData;

final readonly class SetConversations implements SetData
{
    /** @param array<string, string> $topics Fixture topics by page key. */
    public function __construct(public array $topics = [])
    {
    }
}
