<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailBounceCursor;

interface MailBounceCursors
{
    public function get(string $sourceKey): ?MailBounceCursor;

    public function save(MailBounceCursor $cursor): void;
}
