<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

/** An operator or one of its parts breaks the rules. Violations carry the dotted path and a code, never a value. */
final class OperatorInvalid extends \InvalidArgumentException
{
    /** @param list<array{field: string, code: string}> $violations */
    public function __construct(public readonly array $violations)
    {
        parent::__construct('Invalid operator: ' . implode(', ', array_map(static fn (array $violation): string => $violation['field'] . ' ' . $violation['code'], $violations)));
    }
}
