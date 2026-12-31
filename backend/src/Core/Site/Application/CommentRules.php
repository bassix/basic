<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Published content preferences; no settings entity or operator identity crosses the boundary. */
final readonly class CommentRules
{
    public function __construct(
        public bool $defaultOpen = true,
        public bool $customersOnly = false,
        public bool $notifyOperator = true,
    ) {
    }
}
