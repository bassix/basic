<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

/** The operator of the admin form as typed so far, for the preview of the legal notice: values are checked, the duties of the matrix are not, and it is never stored. */
final class OperatorDraft extends Operator
{
    #[\Override]
    public function isDraft(): bool
    {
        return true;
    }
}
