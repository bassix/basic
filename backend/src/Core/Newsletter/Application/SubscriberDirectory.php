<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

/** Read side of the admin (R-30-20): rows are plain arrays of the fields the list shows, never the entity. */
interface SubscriberDirectory
{
    public const int DEFAULT_LIMIT = 25;

    public const int MAX_LIMIT = 100;

    /**
     * @return array{items: list<array<string, string|null>>, total: int, counts: array<string, int>, totals: array<string, int>} newest sign-up first; `counts` holds the number per status that match the other filters, `totals` all of them
     */
    public function page(SubscriberFilter $filter, int $page, int $limit): array;

    /** The number of subscribers matching the same filter as the admin listing. */
    public function count(SubscriberFilter $filter): int;

    /** @return \Generator<int, array<string, string|null>> every row of the filter, oldest first, in batches */
    public function all(SubscriberFilter $filter): \Generator;
}
