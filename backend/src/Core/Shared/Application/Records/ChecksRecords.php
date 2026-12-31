<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/**
 * What has to hold between the finished rows of a context, and what no column and no foreign key can say (#2860). Asked once,
 * inside the transaction of the import after its last step, and in a dry run too. So a damaged file is refused, and a mistake of
 * our own in the mapping of an older file as well.
 */
interface ChecksRecords
{
    /** @return array<string, list<string>> ids by the rule they break, the rule in words for the operator; empty when all of it holds */
    public function brokenRules(): array;
}
