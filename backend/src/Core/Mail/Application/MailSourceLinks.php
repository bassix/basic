<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** Narrow read contract: the navigable parent of a mail's source record, never the source record's own identity. */
interface MailSourceLinks
{
    /**
     * @param list<array{occasion: string, recordId: string}> $sources
     *
     * @return array<string,string> source record ID => ID of the contact enquiry that still exists; sources without one are absent
     */
    public function contactRequestIds(array $sources): array;

    /** A known name only when the source still belongs to the actual recipient address. */
    public function recipientName(string $occasion, string $recordId, string $address): ?string;
}
