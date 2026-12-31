<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Contact\Application\ContactImportCursor;
use App\Core\Contact\Presentation\Api\ContactImportStatusProvider;

#[ApiResource(operations: [new Get(uriTemplate: '/admin/contact-import-status', defaults: ['_action' => 'contact.read'], stateless: false, openapi: new \ApiPlatform\OpenApi\Model\Operation(parameters: [new \ApiPlatform\OpenApi\Model\Parameter(name: 'page', in: 'query', description: 'Page of 50 unresolved request IDs.', schema: ['type' => 'integer', 'minimum' => 1, 'maximum' => 999999]), new \ApiPlatform\OpenApi\Model\Parameter(name: 'sort', in: 'query', schema: ['type' => 'string', 'enum' => ContactRequestPage::SORT_FIELDS, 'default' => 'received']), new \ApiPlatform\OpenApi\Model\Parameter(name: 'direction', in: 'query', schema: ['type' => 'string', 'enum' => ['asc', 'desc'], 'default' => 'desc'])]), provider: ContactImportStatusProvider::class)])]
final readonly class ContactImportStatus
{
    /** @param list<string> $requestIds */
    public function __construct(
        public int $importedCount,
        public int $unmatchedCount,
        public ?string $lastCheckedAt,
        public bool $mailboxUnavailable,
        #[\ApiPlatform\Metadata\ApiProperty(openapiContext: ['enum' => ['ok', 'starting', 'recovering', 'recovery_failed', 'catching_up', 'away', 'stopped', 'off'], 'description' => 'Current verified mailbox. Last checked is the last successful scan.'])]
        public string $state,
        #[\ApiPlatform\Metadata\ApiProperty(openapiContext: ['type' => 'array', 'items' => ['type' => 'string', 'format' => 'uuid'], 'description' => 'Unresolved requests. Mark read or done after checking the mailbox.'])]
        public array $requestIds,
        public int $page,
        public int $pages,
        #[\ApiPlatform\Metadata\ApiProperty(openapiContext: ['type' => ['string', 'null'], 'enum' => ['mail_server_silent', null], 'description' => 'mail_server_silent: the mail server does not answer, so no answers arrive for now.'])]
        public ?string $serverFault = null,
    ) {
    }

    /**
     * @param array{imported:int,unmatched:int,failed:int} $totals
     * @param list<string>                                 $ids
     */
    public static function of(?ContactImportCursor $cursor, array $totals, bool $enabled, \DateTimeImmutable $now, array $ids, int $page, ?int $waitingSince = null, ?string $serverFault = null): self
    {
        $state = match (true) {
            !$enabled                                       => 'off',
            !$cursor instanceof ContactImportCursor         => null !== $waitingSince && $now->getTimestamp() - $waitingSince > 300 ? 'stopped' : 'starting',
            $cursor->updatedAt < $now->modify('-5 minutes') => $cursor->mailboxUnavailable ? 'away' : 'stopped',
            null === $cursor->uidValidity, $cursor->hasMore => 'catching_up',
            $cursor->historyFailed                          => 'recovery_failed',
            $cursor->historyUid < $cursor->historyEnd       => 'recovering',
            default                                         => 'ok',
        };

        return new self($totals['imported'], $totals['unmatched'], null === $cursor?->uidValidity ? null : $cursor->updatedAt->format(\DATE_ATOM), 'away' === $state, $state, $ids, $page, max(1, (int) ceil($totals['unmatched'] / 50)), $serverFault);
    }
}
