<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

/**
 * Who a campaign goes to (R-30-21, R-30-30): the members of any of the `lists` (none means every list), narrowed by the
 * `criteria` of a segment (`list`, `locale`, `source`, `from`, `to`). Whatever it says, only `confirmed` subscribers are
 * selected: the status is not part of the target. No lists and no criteria is the default, every confirmed subscriber.
 */
final readonly class CampaignTarget
{
    /**
     * @param list<string>          $lists    list ids
     * @param array<string, string> $criteria
     */
    public function __construct(public array $lists = [], public array $criteria = [])
    {
    }

    /** @param array{lists: list<string>, segment: array{id: string, name: string, criteria: array<string, string>}|null}|null $stored */
    public static function fromStored(?array $stored): self
    {
        return new self($stored['lists'] ?? [], $stored['segment']['criteria'] ?? []);
    }

    public function isAll(): bool
    {
        return [] === $this->lists && [] === $this->criteria;
    }
}
