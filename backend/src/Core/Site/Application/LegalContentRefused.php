<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** The title or body of a legal document was refused; nothing was written. The violations name the field and a code, never a value. */
final class LegalContentRefused extends \RuntimeException
{
    /** @param list<array{field: string, code: string}> $violations */
    public function __construct(public readonly array $violations)
    {
        parent::__construct('The legal document content was refused.');
    }
}
