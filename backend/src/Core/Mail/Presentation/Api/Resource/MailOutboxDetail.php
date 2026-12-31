<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Mail\Presentation\Api\MailOutboxProvider;

#[ApiResource(shortName: 'MailOutboxDetail', operations: [
    new Get(uriTemplate: '/admin/outbox/{id}', defaults: ['_action' => 'mail.outbox.read'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, normalizationContext: ['skip_null_values' => true], provider: MailOutboxProvider::class),
])]
final readonly class MailOutboxDetail
{
    /** @param list<array<string,mixed>>|null $timeline
     * @param list<array<string,mixed>>|null                                                 $delivery
     * @param array{kind:string,at:string}|null                                              $deliveryReport
     * @param array{subject:string,version:int,recipient?:string,recipientRole?:string}|null $resendSource
     */
    public function __construct(
        #[ApiProperty(identifier: true)]
        public string $id,
        public string $kind,
        public string $createdAt,
        public ?string $subject,
        public string $sending,
        public string $filing,
        public string $sourceType,
        public string $sourceId,
        public bool $snapshotAvailable,
        public ?string $sourceLinkId = null,
        public ?string $recipient = null,
        public ?string $accountId = null,
        public ?string $messageId = null,
        public ?int $size = null,
        public ?string $acceptedAt = null,
        public ?string $failureReason = null,
        public ?string $transportRoute = null,
        public ?array $timeline = null,
        public ?string $snapshotSha256 = null,
        public ?int $uid = null,
        public ?int $uidValidity = null,
        public ?string $folder = null,
        public ?string $resendOf = null,
        public ?int $sourceVersion = null,
        public string $route = 'environment-bootstrap',
        public ?array $deliveryReport = null,
        public ?array $delivery = null,
        public ?array $resendSource = null,
        public ?string $recipientRole = null,
        public ?string $recipientName = null,
    ) {
    }
}
