<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/**
 * Address roles of outgoing mail (R-95-50), server-side only: never an API resource, never serialized, never logged
 * (R-95-07). Built by {@see GetOperatorMailRouting}; `bounceAddress` and `publicReplyAddress` are already resolved
 * (empty = `fromAddress`).
 */
final readonly class OperatorMailRouting
{
    /**
     * @param list<string> $contactRecipients
     * @param list<string> $systemRecipients
     * @param list<string> $moderationRecipients
     */
    public function __construct(
        public array $contactRecipients,
        public array $systemRecipients,
        public array $moderationRecipients,
        public string $fromAddress,
        public string $bounceAddress,
        public string $publicReplyAddress,
    ) {
    }
}
