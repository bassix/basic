<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailContentErasure;
use App\Core\Mail\Domain\MailIntent;

/** Jobs are committed with the reference-clearing transaction and survive removal of the MailIntent row. */
interface MailContentErasures
{
    public function enqueue(MailIntent $intent): void;

    public function get(string $id): ?MailContentErasure;

    /** @return list<MailContentErasure> */
    public function pending(int $limit): array;

    public function acknowledge(string $id): void;
}
