<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\Operator;

/**
 * Release of the conditional operator details (data contract 92): public only what the validation matrix
 * (`config/operator-rules.yaml`, {@see OperatorRules}) releases for legal form, country and offering. A released field
 * is still only published when it has a value and when the positive list of `GetPublicOperator` names it; `dpoEmail`
 * is on no such list.
 */
final readonly class ReleasedConditionalFields
{
    public function __construct(private OperatorRules $rules)
    {
    }

    /** @return list<string> the names of the conditional details that may be published for this operator */
    public function for(Operator $operator): array
    {
        return $this->rules->released($operator->legalForm, $operator->countryCode, $operator->offering);
    }
}
