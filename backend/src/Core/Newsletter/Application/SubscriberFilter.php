<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Shared\Application\CustomerFilter;

/** The filter of the admin list and of the export (R-30-20): every field is optional; the dates are inclusive days. */
final readonly class SubscriberFilter
{
    public const int SEARCH_MAX = 200;

    public function __construct(
        public ?string $status = null,
        public ?string $locale = null,
        public ?string $source = null,
        public ?\DateTimeImmutable $from = null,
        public ?\DateTimeImmutable $to = null,
        public ?string $search = null,
        public ?string $list = null,
        public ?CustomerFilter $customer = null,
    ) {
    }

    /** @return list<string> */
    public static function statuses(): array
    {
        return array_map(static fn (SubscriberStatus $status): string => $status->value, SubscriberStatus::cases());
    }

    /** @return array<string, string> the non-empty parts, for the journal of an export: no address ever appears in it */
    public function describe(): array
    {
        return array_filter([
            'customer' => $this->customer instanceof CustomerFilter ? 'yes' : null, 'status' => $this->status, 'locale' => $this->locale, 'source' => $this->source,
            'from'     => $this->from?->format('Y-m-d'), 'to' => $this->to?->modify('-1 day')->format('Y-m-d'), 'search' => null === $this->search ? null : 'yes', 'list' => $this->list,
        ], static fn (?string $part): bool => null !== $part);
    }
}
