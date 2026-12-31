<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Domain\HttpsUrl;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\OperatorAddress;
use App\Core\Site\Domain\OperatorContact;
use App\Core\Site\Domain\OperatorDeveloper;
use App\Core\Site\Domain\OperatorDraft;
use App\Core\Site\Domain\OperatorPeople;
use App\Core\Site\Domain\OperatorPerson;
use App\Core\Site\Domain\OperatorPolicy;
use App\Core\Site\Domain\OperatorRouting;
use App\Core\Site\Domain\OperatorValidation;

/**
 * `OperatorAdmin` (92 "Data contract Site", R-32-21): every field of the operator in one flat record, internal
 * recipients and transport included, so it is for `ROLE_ADMIN` only. {@see self::check()} reads a submitted record:
 * text is trimmed (blank becomes null), a person is {name, address?, email?, phone?} with empty optional members
 * dropped, or {sameAs: "owner"} (not for the owner). Violations carry the dotted path and a code, never a value.
 *
 * @phpstan-type Violation array{field: string, code: string}
 */
final class OperatorRecord
{
    /** The fields in the order of the contract; the names of the `Operator` properties. */
    public const array FIELDS = Operator::FIELDS;

    /** @var list<Violation> */
    private array $violations = [];

    private function __construct()
    {
    }

    /** @return array<string, mixed> the record of a stored operator, keys in the order of {@see self::FIELDS} */
    public static function of(Operator $operator): array
    {
        return array_combine(self::FIELDS, array_map(static fn (string $field): mixed => $operator->{$field}, self::FIELDS));
    }

    /**
     * @param array<array-key, mixed> $payload  the members of the request body; a missing member counts as empty
     * @param bool                    $complete whether the duties of the matrix apply (a save) or only the values are checked (a draft)
     *
     * @return array{array<string, mixed>, list<Violation>} the normalized record and its violations
     */
    public static function check(array $payload, OperatorRules $rules, bool $complete): array
    {
        $check = new self();

        /** @var array<string, mixed> $record */
        $record = [];

        foreach (self::FIELDS as $field) {
            $value = $payload[$field] ?? null;
            $record[$field] = match (true) {
                \in_array($field, OperatorValidation::ADDRESSES, true)  => $check->address($field, $value),
                \in_array($field, OperatorValidation::RECIPIENTS, true) => $check->entries($field, $value, $check->address(...)),
                'representatives' === $field                            => $check->entries($field, $value, $check->role(...)),
                isset(OperatorValidation::TEXT[$field])                 => $check->text($field, $value, OperatorValidation::TEXT[$field]),
                default                                                 => $check->role($field, $value),
            };
        }

        foreach (['countryCode', 'hostingCountry', 'developerCountryCode'] as $field) {
            $code = self::textOf($record, $field);
            $record[$field] = null === $code ? null : strtoupper($code);
            $check->expect($field, null === $record[$field] || OperatorValidation::isCountry($record[$field]));
        }

        foreach (['website', 'developerUrl'] as $field) {
            $url = self::textOf($record, $field);
            $check->expect($field, null === $url || HttpsUrl::isValid($url));
        }

        foreach (OperatorValidation::values(array_intersect_key($record, array_flip(['developerCompany', 'developerStreet', 'developerPostalCode', 'developerCity', 'developerCountryCode', 'developerPhone', 'developerEmail', 'developerUrl']))) as $violation) {
            $check->expect($violation['field'], false, $violation['code']);
        }
        $check->expect('owner', !\is_array($record['owner']) || !isset($record['owner']['sameAs']));

        // The matrix is the domain's: the same rules decide here and when the operator is built.
        foreach (OperatorValidation::matrix($record, $rules, $complete) as $violation) {
            $check->expect($violation['field'], false, $violation['code']);
        }
        [$legalForm, $countryCode, $offering] = [self::textOf($record, 'legalForm'), self::textOf($record, 'countryCode'), self::textOf($record, 'offering')];

        foreach (array_keys($record) as $field) {
            $record[$field] = $rules->applies($field, (string) $legalForm, (string) $countryCode, (string) $offering) ? $record[$field] : null;
        }

        return [$record, $check->violations];
    }

    /**
     * The entity of a checked record; a draft without an offering is shown as a company (no § 18 MStV person), and it
     * lacks the duties of the matrix.
     *
     * @param array<string, mixed> $record
     */
    public static function toOperator(array $record, OperatorPolicy $policy, bool $complete = true): Operator
    {
        $text = static fn (string $field): string => self::textOf($record, $field) ?? '';
        $optional = static fn (string $field): ?string => self::textOf($record, $field);
        $persons = static fn (mixed $list): array => array_values(array_map(static fn (array $person): OperatorPerson => OperatorPerson::of($person) ?? new OperatorPerson(''), \is_array($list) ? $list : []));
        $one = static fn (string $field): OperatorPerson => OperatorPerson::of(\is_array($record[$field] ?? null) ? $record[$field] : null) ?? new OperatorPerson('');
        $list = static fn (string $field): array => \is_array($record[$field] ?? null) ? array_values($record[$field]) : [];

        return new ($complete ? Operator::class : OperatorDraft::class)(
            $policy,
            legalName: $text('legalName'),
            legalForm: $text('legalForm'),
            offering: $optional('offering') ?? 'company',
            address: new OperatorAddress($text('street'), $text('houseNumber'), $text('postalCode'), $text('city'), $text('countryCode'), $optional('addressSuffix'), $optional('region')),
            people: new OperatorPeople($one('owner'), $persons($record['representatives'] ?? []), $one('contactPerson'), OperatorPerson::of(\is_array($record['responsiblePerson'] ?? null) ? $record['responsiblePerson'] : null), $optional('responsibleAddress')),
            contact: new OperatorContact($text('publicEmail'), $text('publicPhone'), $optional('mobile'), $optional('whatsapp'), $optional('fax'), $optional('website')),
            routing: new OperatorRouting($list('contactRecipients'), $list('systemRecipients'), $text('fromAddress'), $text('bounceAddress'), $text('publicReplyAddress'), $list('moderationRecipients'), $optional('dpoEmail')),
            hostingProvider: $text('hostingProvider'),
            hostingCountry: $text('hostingCountry'),
            tradeName: $optional('tradeName'),
            registerCourt: $optional('registerCourt'),
            registerNumber: $optional('registerNumber'),
            vatId: $optional('vatId'),
            economicId: $optional('economicId'),
            supervisoryAuthority: $optional('supervisoryAuthority'),
            professionalInfo: $optional('professionalInfo'),
            dpoName: $optional('dpoName'),
            developer: new OperatorDeveloper($optional('developerCompany'), $optional('developerStreet'), $optional('developerPostalCode'), $optional('developerCity'), $optional('developerCountryCode'), $optional('developerPhone'), $optional('developerEmail'), $optional('developerUrl')),
        );
    }

    /** @param array<string, mixed> $record */
    private static function textOf(array $record, string $field): ?string
    {
        return \is_string($record[$field] ?? null) ? $record[$field] : null;
    }

    private function text(string $field, mixed $value, int $max): ?string
    {
        if (null === $value) {
            return null;
        }

        if ('developerPhone' === $field) {
            $this->expect($field, !\is_string($value) || mb_strlen($value) <= 64);
        }
        $lines = \in_array($field, OperatorValidation::MULTI_LINE, true) ? '(?!\r?\n)' : '';
        $value = \is_string($value) && 1 !== preg_match('/' . $lines . '[\x00-\x1F\x7F]/u', $value) && mb_check_encoding($value, 'UTF-8') ? trim($value) : null;
        $this->expect($field, null !== $value);
        $this->expect($field, null === $value || mb_strlen($value) <= $max, 'developerPhone' === $field ? 'invalid' : 'too_long');

        return null === $value || '' === $value ? null : $value;
    }

    private function address(string $field, mixed $value): ?string
    {
        $value = $this->text($field, $value, OperatorValidation::PERSON['email']);
        $this->expect($field, null === $value || MailConfiguration::isAddress($value));

        return $value;
    }

    /**
     * @param \Closure(string, mixed): mixed $entry
     *
     * @return list<mixed>
     */
    private function entries(string $field, mixed $value, \Closure $entry): array
    {
        $this->expect($field, null === $value || (\is_array($value) && array_is_list($value) && \count($value) <= OperatorValidation::MAX_ENTRIES));
        $entries = \is_array($value) && array_is_list($value) ? array_slice($value, 0, OperatorValidation::MAX_ENTRIES) : [];

        foreach ($entries as $index => $item) {
            $entries[$index] = $entry($field . '.' . $index, $item);
            $this->expect($field . '.' . $index, OperatorValidation::filled($entries[$index]), 'required');
        }

        return $entries;
    }

    /** @return array<string, string>|null a person with its non-empty members, `{sameAs: "owner"}`, or null for an empty one */
    private function role(string $path, mixed $value): ?array
    {
        if (null === $value || ['sameAs' => 'owner'] === $value) {
            return $value;
        }
        $valid = \is_array($value) && !array_is_list($value) && [] === array_diff_key($value, OperatorValidation::PERSON);
        $this->expect($path, $valid);
        $person = [];

        foreach ($valid ? OperatorValidation::PERSON : [] as $member => $max) {
            $text = 'email' === $member ? $this->address($path . '.email', $value[$member] ?? null) : $this->text($path . '.' . $member, $value[$member] ?? null, $max);
            $person += null === $text ? [] : [$member => $text];
        }

        return [] === $person ? null : ['name' => '', ...$person];
    }

    private function expect(string $field, bool $holds, string $code = 'invalid'): void
    {
        if (!$holds && !$this->flagged($field)) {
            $this->violations[] = ['field' => $field, 'code' => $code];
        }
    }

    /** Whether the field or a member of it has a violation already: one violation per path is enough. */
    private function flagged(string $field): bool
    {
        return array_any($this->violations, static fn (array $violation): bool => $violation['field'] === $field || str_starts_with($violation['field'], $field . '.'));
    }
}
