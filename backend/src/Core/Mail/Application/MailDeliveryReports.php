<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailDeliveryReport;

interface MailDeliveryReports
{
    /** Stores the report and its delivery event; false for duplicates, an already terminal intent or capped nonterminal noise. A first hard failure is never capped. */
    public function add(MailDeliveryReport $report): bool;

    /** Whether a hard failure is recorded for the intent already: every later report about it is ignored by all counters. */
    public function hasHard(string $intentId): bool;

    /** Distinct intents sent to the address since `$since` (the intents' send time) that have a hard failure. */
    public function hardIntentsSince(string $address, \DateTimeImmutable $since): int;

    /**
     * The last `$window` accepted bulk mails and how many of them have a hard failure reported after `$after`.
     *
     * @return array{hard:int,sent:int}
     */
    public function bulkBurst(int $window, ?\DateTimeImmutable $after): array;

    /** Deletes reports received before the instant (data retention); returns the count. */
    public function purgeBefore(\DateTimeImmutable $before): int;
}
