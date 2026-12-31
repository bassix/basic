<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

/** One matched report about one of our own messages (R-33-30); metadata only, never the report's text. */
class MailDeliveryReport
{
    public const string HARD = 'hard';
    public const string POLICY = 'policy';
    public const string DELAYED = 'delayed';

    public function __construct(
        public readonly string $id,
        public readonly string $reportHash,
        public readonly string $intentId,
        public readonly string $address,
        public readonly string $outcome,
        public readonly string $statusCode,
        public readonly \DateTimeImmutable $receivedAt,
    ) {
    }
}
