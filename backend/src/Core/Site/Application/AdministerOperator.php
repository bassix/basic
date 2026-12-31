<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Domain\Operator;

/**
 * The operator for the admin (R-32-21): `record` reads every field, `replace` checks a submitted record against the
 * validation matrix and replaces the stored operator as a whole, `draft` only builds the entity for a preview and
 * stores nothing. A member that is not a field refuses the
 * whole request (`invalid_request`); bad or missing values refuse it with violations (`validation`).
 */
final readonly class AdministerOperator
{
    public function __construct(private SiteRepository $site, private OperatorRules $rules)
    {
    }

    /** @return array<string, mixed>|null the stored record, null while no operator is set up */
    public function record(): ?array
    {
        $operator = $this->site->operator();

        return $operator instanceof Operator ? OperatorRecord::of($operator) : null;
    }

    /**
     * @param array<array-key, mixed> $payload
     *
     * @return array<string, mixed> the stored record
     */
    public function replace(array $payload): array
    {
        $operator = $this->checked($payload, true);
        $stored = $this->site->operator();

        if ($stored instanceof Operator) {
            $stored->replaceWith($operator);
            $operator = $stored;
        }
        $this->site->saveOperator($operator);

        return OperatorRecord::of($operator);
    }

    /** @param array<array-key, mixed> $payload */
    public function draft(array $payload): Operator
    {
        return $this->checked($payload, false);
    }

    /** @param array<array-key, mixed> $payload */
    private function checked(array $payload, bool $complete): Operator
    {
        if ([] !== array_diff(array_keys($payload), OperatorRecord::FIELDS)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        [$record, $violations] = OperatorRecord::check($payload, $this->rules, $complete);

        return [] === $violations ? OperatorRecord::toOperator($record, $this->rules, $complete) : throw new Rejected(Rejection::Validation, violations: $violations);
    }
}
