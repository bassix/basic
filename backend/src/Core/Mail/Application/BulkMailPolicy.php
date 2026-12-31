<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** The owner of bulk mail defines its occasion, availability and recipient disclosure. */
interface BulkMailPolicy
{
    public function isHeld(): bool;

    public function occasion(): string;

    public function active(): bool;

    /** @return array{address:bool,subscriber:bool,retry:bool,module:bool} */
    public function historyAccess(): array;
}
