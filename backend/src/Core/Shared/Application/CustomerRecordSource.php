<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/**
 * One area whose records carry the e-mail address of a person who may be a customer (plan 31, section 12). The two are
 * matched by the normalized address when they are read; nothing is stored or merged (R-31-78, R-31-79). The caller
 * asks only for a viewer who may read the area and while its module is on (R-31-80). Records in the trash are not there.
 */
#[AutoconfigureTag('app.customer_record_source')]
interface CustomerRecordSource
{
    /** A count is exact up to here; one more means "more than 99". */
    public const int COUNT_LIMIT = 100;

    public function kind(): string;

    public function module(): string;

    public function permission(): string;

    /** @param string $address a normalized address; null when the area holds no record of it */
    public function recordsOf(string $address): ?CustomerRecordSummary;

    /** @return array{id: string, company: ?string, first: ?string, last: ?string, mainAddress: ?string}|null */
    public function ownerOf(string $id): ?array;
}
