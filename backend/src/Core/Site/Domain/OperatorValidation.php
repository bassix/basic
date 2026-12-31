<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Domain\HttpsUrl;
use App\Core\Shared\Domain\MailAddress;

/**
 * The one validation path of the operator (ARCH-03): the model, its value objects and the API check of the admin form
 * all use these rules. {@see self::values()} checks the form of each value, {@see self::settle()} adds the matrix
 * (legal form, offering, conditional fields, duties). Violations carry the dotted path and a code, never a value.
 *
 * @phpstan-type Violation array{field: string, code: string}
 */
final class OperatorValidation
{
    /** Text and its column length; only the two multi-line fields may hold LF or CR LF, no field another control character. */
    public const array TEXT = [
        'legalName'        => 255, 'tradeName' => 255, 'legalForm' => 32, 'offering' => 16, 'street' => 255, 'houseNumber' => 32, 'addressSuffix' => 255,
        'postalCode'       => 32, 'city' => 255, 'region' => 255, 'countryCode' => 2, 'publicPhone' => 64, 'mobile' => 64, 'whatsapp' => 64, 'fax' => 64,
        'website'          => 255, 'registerCourt' => 255, 'registerNumber' => 64, 'vatId' => 32, 'economicId' => 32, 'supervisoryAuthority' => 255,
        'dpoName'          => 255, 'hostingProvider' => 255, 'hostingCountry' => 2, 'professionalInfo' => 2000, 'responsibleAddress' => 1000,
        'developerCompany' => 255, 'developerStreet' => 255, 'developerPostalCode' => 32, 'developerCity' => 255, 'developerCountryCode' => 2, 'developerPhone' => 64, 'developerUrl' => 255,
    ];

    public const array MULTI_LINE = ['professionalInfo', 'responsibleAddress'];

    /** Single e-mail addresses; they reach mail headers. */
    public const array ADDRESSES = ['publicEmail', 'fromAddress', 'bounceAddress', 'publicReplyAddress', 'dpoEmail', 'developerEmail'];

    public const array RECIPIENTS = ['contactRecipients', 'systemRecipients', 'moderationRecipients'];

    public const array PERSON = ['name' => 255, 'address' => 255, 'email' => 254, 'phone' => 64];

    public const int MAX_ENTRIES = 20;

    /** ISO 3166-1 alpha-2, the officially assigned codes. */
    private const string COUNTRIES = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW';

    public static function isCountry(string $code): bool
    {
        return str_contains(' ' . self::COUNTRIES . ' ', ' ' . $code . ' ');
    }

    /** Whether a value counts as filled for a duty of the matrix: text not blank, a list not empty, a person named or held by the owner. */
    public static function filled(mixed $value): bool
    {
        return match (true) {
            \is_array($value)  => [] !== $value && '' !== ($value['name'] ?? null),
            \is_string($value) => '' !== trim($value),
            default            => null !== $value,
        };
    }

    /**
     * The form of the values present in the record: lengths, characters, country codes, addresses, the website and the
     * persons. A blank value is no violation here; duties are the matrix' business.
     *
     * @param array<string, mixed> $record
     *
     * @return list<Violation>
     */
    public static function values(array $record): array
    {
        $violations = [];
        $expect = static function (string $field, bool $holds, string $code = 'invalid') use (&$violations): void {
            if (!$holds && !array_any($violations, static fn (array $violation): bool => $violation['field'] === $field || str_starts_with($violation['field'], $field . '.'))) {
                $violations[] = ['field' => $field, 'code' => $code];
            }
        };

        foreach (array_intersect_key($record, self::TEXT) as $field => $value) {
            $expect($field, null === $value || self::isText($value, \in_array($field, self::MULTI_LINE, true)));
            $expect($field, !\is_string($value) || mb_strlen($value) <= self::TEXT[$field], 'developerPhone' === $field ? 'invalid' : 'too_long');
        }

        if (\is_string($record['developerCompany'] ?? null)) {
            $expect('developerCompany', ComposedText::fits($record['developerCompany'], self::TEXT['developerCompany']), 'too_long');
        }

        foreach (['countryCode', 'hostingCountry', 'developerCountryCode'] as $field) {
            $expect($field, !\is_string($record[$field] ?? null) || '' === $record[$field] || self::isCountry($record[$field]));
        }

        foreach (array_intersect_key($record, array_flip(self::ADDRESSES)) as $field => $value) {
            $expect($field, null === $value || '' === $value || (\is_string($value) && MailAddress::isValid($value)));
        }

        foreach (array_intersect_key($record, array_flip(self::RECIPIENTS)) as $field => $value) {
            $expect($field, \is_array($value) && array_is_list($value) && \count($value) <= self::MAX_ENTRIES);

            foreach (\is_array($value) ? $value : [] as $index => $entry) {
                $expect($field . '.' . $index, \is_string($entry) && MailAddress::isValid($entry));
            }
        }

        foreach (['website', 'developerUrl'] as $field) {
            $expect($field, !isset($record[$field]) || ('developerUrl' === $field && '' === $record[$field]) || (\is_string($record[$field]) && HttpsUrl::isValid($record[$field])));
        }

        $phone = $record['developerPhone'] ?? null;
        $expect('developerPhone', null === $phone || (\is_string($phone) && ('' === trim($phone) || (1 === preg_match('/^[0-9 +().\/\-]+$/D', $phone) && 1 === preg_match('/^[0-9]{7,15}$/D', preg_replace('/[^0-9]/', '', $phone) ?? '')))));
        $expect('owner', !\is_array($record['owner'] ?? null) || !isset($record['owner']['sameAs']));

        foreach (['owner', 'contactPerson', 'responsiblePerson'] as $field) {
            self::person($field, $record[$field] ?? null, $violations);
        }
        $expect('representatives', !isset($record['representatives']) || (\is_array($record['representatives']) && array_is_list($record['representatives']) && \count($record['representatives']) <= self::MAX_ENTRIES));

        foreach (\is_array($record['representatives'] ?? null) ? $record['representatives'] : [] as $index => $person) {
            self::person('representatives.' . $index, $person, $violations);
        }

        return $violations;
    }

    /**
     * Checks the record against the matrix: legal form and offering must be offered, a conditional field that no rule
     * applies is emptied, and a complete record fills every duty.
     *
     * @param array<string, mixed> $record
     *
     * @return array{array<string, mixed>, list<Violation>} the record without the fields that do not apply, and the violations
     */
    public static function settle(array $record, OperatorPolicy $policy, bool $complete): array
    {
        $violations = self::values($record);
        [$legalForm, $countryCode, $offering] = [(string) ($record['legalForm'] ?? ''), (string) ($record['countryCode'] ?? ''), (string) ($record['offering'] ?? '')];

        foreach (self::matrix($record, $policy, $complete) as $violation) {
            $violations[] = $violation;
        }

        foreach (array_keys($record) as $field) {
            if (str_starts_with($field, 'developer') && \is_string($record[$field])) {
                $record[$field] = '' === trim($record[$field]) ? null : trim($record[$field]);
            }
            $record[$field] = $policy->applies($field, $legalForm, $countryCode, $offering) ? $record[$field] : null;
        }

        return [$record, array_values(array_unique($violations, \SORT_REGULAR))];
    }

    /**
     * @param array<string, mixed> $record
     *
     * @return list<Violation>
     */
    public static function matrix(array $record, OperatorPolicy $policy, bool $complete): array
    {
        [$legalForm, $countryCode, $offering] = [(string) ($record['legalForm'] ?? ''), (string) ($record['countryCode'] ?? ''), (string) ($record['offering'] ?? '')];
        $violations = [];

        foreach ([['legalForm', $legalForm, $policy->legalForms()], ['offering', $offering, $policy->offerings()]] as [$field, $value, $offered]) {
            if ('' !== $value && !\in_array($value, $offered, true)) {
                $violations[] = ['field' => $field, 'code' => 'invalid'];
            }
        }

        foreach ($complete ? $policy->required($legalForm, $countryCode, $offering) : [] as $field) {
            $applies = $policy->applies($field, $legalForm, $countryCode, $offering);

            if ($applies && !self::filled($record[$field] ?? null)) {
                $violations[] = ['field' => $field, 'code' => 'required'];
            }
        }

        return $violations;
    }

    /** @param list<Violation> $violations */
    private static function person(string $path, mixed $person, array &$violations): void
    {
        if (null === $person || ['sameAs' => 'owner'] === $person) {
            return;
        }
        $holds = \is_array($person) && !array_is_list($person) && [] === array_diff_key($person, self::PERSON);

        foreach ($holds ? $person : [] as $member => $value) {
            $holds = $holds && \is_string($value) && self::isText($value, false) && mb_strlen($value) <= self::PERSON[$member]
                && ('email' !== $member || '' === $value || MailAddress::isValid($value));
        }

        if (!$holds) {
            $violations[] = ['field' => $path, 'code' => 'invalid'];
        }
    }

    private static function isText(mixed $value, bool $multiLine): bool
    {
        return \is_string($value) && 1 !== preg_match('/' . ($multiLine ? '(?!\r?\n)' : '') . '[\x00-\x1F\x7F]/u', $value) && mb_check_encoding($value, 'UTF-8');
    }
}
