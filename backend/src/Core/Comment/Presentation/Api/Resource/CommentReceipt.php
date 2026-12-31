<?php

declare(strict_types=1);

namespace App\Core\Comment\Presentation\Api\Resource;

final readonly class CommentReceipt
{
    public function __construct(public string $status = 'accepted')
    {
    }
}
