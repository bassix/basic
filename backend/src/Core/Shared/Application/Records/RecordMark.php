<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** The fingerprint of a host key that both installations must share. The name is part of the file format and never changes. */
final readonly class RecordMark
{
    /** @param string $label how the operator finds the key, for example the name in the .env file */
    public function __construct(public string $name, public string $fingerprint, public string $label)
    {
    }
}
