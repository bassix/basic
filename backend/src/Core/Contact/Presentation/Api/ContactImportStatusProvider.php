<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Contact\Application\ContactImportCursors;
use App\Core\Contact\Application\IncomingReplies;
use App\Core\Contact\Presentation\Api\Resource\ContactImportStatus;

/** @implements ProviderInterface<ContactImportStatus> */
final readonly class ContactImportStatusProvider implements ProviderInterface
{
    public function __construct(private ContactImportCursors $cursors, private IncomingReplies $mailbox, private \App\Core\Shared\Application\Clock $clock, private \Symfony\Contracts\Cache\CacheInterface $cache)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ContactImportStatus
    {
        $key = $this->mailbox->sourceKey();
        $request = $context['request'] ?? null;
        $query = $request instanceof \Symfony\Component\HttpFoundation\Request ? $request->query->all() : [];
        $value = $query['page'] ?? '1';
        $sort = $query['sort'] ?? 'received';
        $direction = $query['direction'] ?? 'desc';

        if (!\in_array($sort, Resource\ContactRequestPage::SORT_FIELDS, true)) {
            throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::Validation, violations: [['field' => 'sort', 'code' => 'invalid']]);
        }

        if (!\in_array($direction, ['asc', 'desc'], true)) {
            throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::Validation, violations: [['field' => 'direction', 'code' => 'invalid']]);
        }

        if (!\is_string($value) || 1 !== preg_match('/^[1-9]\d{0,5}$/D', $value)) {
            throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::Validation, violations: [['field' => 'page', 'code' => 'invalid']]);
        }
        $page = (int) $value;

        $now = $this->clock->now();
        $cursor = null === $key ? null : $this->cursors->get($key);
        $waiting = null !== $key && !$cursor instanceof \App\Core\Contact\Application\ContactImportCursor
            ? $this->cache->get('contact.start.' . $key, static fn (): int => $now->getTimestamp())
            : null;

        return ContactImportStatus::of($cursor, $this->cursors->totals(), null !== $key, $now, $this->cursors->warnings(($page - 1) * 50, $sort, $direction), $page, $waiting, $this->mailbox->serverFault());
    }
}
