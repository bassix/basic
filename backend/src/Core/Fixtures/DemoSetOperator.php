<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Site\Application\AdministerOperator;
use App\Core\Site\Application\OperatorRecord;
use App\Core\Site\Application\OperatorRules;

/** A declared operator is a complete record; validate it before either writer changes any set data. */
final readonly class DemoSetOperator
{
    public function __construct(
        private AdministerOperator $operator,
        private OperatorRules $rules,
        private DemoSetReport $report,
    ) {
    }

    /** @return array<string, mixed>|null */
    public static function read(string $name, string $manifest): ?array
    {
        $data = json_decode($manifest, false, 32, \JSON_THROW_ON_ERROR);

        if (!$data instanceof \stdClass || !property_exists($data, 'operator')) {
            return null;
        }

        if (!$data->operator instanceof \stdClass) {
            throw new \RuntimeException('Set "' . $name . '" operator must be an object; nothing was changed.');
        }
        $record = json_decode($manifest, true, 32, \JSON_THROW_ON_ERROR);

        return $record['operator'];
    }

    public function validate(DemoSet $set): void
    {
        if (null === $set->operator) {
            return;
        }
        $unknown = array_diff(array_keys($set->operator), OperatorRecord::FIELDS);

        if ([] !== $unknown) {
            throw new \RuntimeException('Set "' . $set->name . '" operator has unknown keys; nothing was changed.');
        }
        [, $violations] = OperatorRecord::check($set->operator, $this->rules, true);

        if ([] !== $violations) {
            $required = array_filter($violations, static fn (array $violation): bool => 'required' === $violation['code']);
            $invalid = array_filter($violations, static fn (array $violation): bool => 'required' !== $violation['code']);
            $details = [];

            if ([] !== $required) {
                $details[] = 'missing required keys: ' . implode(', ', array_column($required, 'field'));
            }

            if ([] !== $invalid) {
                $details[] = 'invalid keys: ' . implode(', ', array_column($invalid, 'field'));
            }

            throw new \RuntimeException('Set "' . $set->name . '" operator ' . implode('; ', $details) . '; nothing was changed.');
        }
    }

    /** Preserve edited installations unless overwrite was requested, as for the other set records. */
    public function apply(DemoSet $set, bool $overwrite): void
    {
        if (null === $set->operator) {
            return;
        }
        $stored = $this->operator->record();

        if (null !== $stored && !$overwrite && 'Demo Studio GmbH' !== $stored['legalName']) {
            $this->report->add($set->name, 'Operator preserved: existing non-demo record; use --overwrite to replace it.');

            return;
        }
        $this->operator->replace($set->operator);
        $omitted = array_diff(OperatorRecord::FIELDS, array_keys($set->operator));
        $cleared = array_filter($omitted, static fn (string $field): bool => !\in_array($stored[$field] ?? null, [null, '', []], true));

        if ([] !== $cleared) {
            $this->report->add($set->name, 'Operator optional keys cleared: ' . implode(', ', $cleared) . '.');
        }
    }
}
