<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

/** Validated internal query; route authorization and projection are supplied separately. */
final readonly class CampaignRecipientQuery
{
    public ?string $q;

    public function __construct(public int $page = 1, public int $limit = 25, public ?string $sending = null, public string $report = 'all', ?string $q = null)
    {
        if ($page < 1 || $page > 100000 || $limit < 1 || $limit > 50
            || (null !== $sending && !\in_array($sending, ['queued', 'sending', 'accepted', 'failed', 'unknown', 'cancelled'], true))
            || !\in_array($report, ['all', 'any', 'none', 'bounced', 'policy', 'delayed'], true)
            || (null !== $q && (!mb_check_encoding($q, 'UTF-8') || mb_strlen($q) > 120 || 1 === preg_match('/\p{C}/u', $q)))
        ) {
            throw new \InvalidArgumentException('Invalid campaign recipient query.');
        }
        $this->q = null === $q || '' === trim($q) ? null : mb_strtolower(trim($q));
    }

    /** @param array<string,mixed> $parameters */
    public static function fromParameters(array $parameters): self
    {
        foreach (['page', 'limit'] as $field) {
            if (isset($parameters[$field]) && (!\is_string($parameters[$field]) || 1 !== preg_match('/^[1-9][0-9]{0,5}$/D', $parameters[$field]))) {
                throw new \InvalidArgumentException('Invalid campaign recipient query.');
            }
        }

        foreach (['q', 'sending', 'report'] as $field) {
            if (isset($parameters[$field]) && !\is_string($parameters[$field])) {
                throw new \InvalidArgumentException('Invalid campaign recipient query.');
            }
        }

        return new self((int) ($parameters['page'] ?? 1), (int) ($parameters['limit'] ?? 25), '' === ($parameters['sending'] ?? '') ? null : $parameters['sending'], $parameters['report'] ?? 'all', $parameters['q'] ?? null);
    }
}
