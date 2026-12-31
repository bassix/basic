<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

/** What the operator model needs from the validation matrix; `OperatorRules` (`config/operator-rules.yaml`) is its one implementation. */
interface OperatorPolicy
{
    /** @return list<string> */
    public function legalForms(): array;

    /** @return list<string> */
    public function offerings(): array;

    /** @return list<string> the fields that must hold a value for these facts */
    public function required(string $legalForm, string $countryCode, string $offering): array;

    /** Whether the field belongs to a record with these facts (a conditional field only while a rule requires or releases it). */
    public function applies(string $field, string $legalForm, string $countryCode, string $offering): bool;
}
