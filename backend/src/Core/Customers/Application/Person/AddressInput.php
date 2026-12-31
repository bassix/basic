<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Application\PostalInput;
use App\Core\Customers\Domain\Person\PersonBook;
use App\Core\Customers\Domain\Person\PostalAddress;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\Uid\Uuid;

/**
 * The bodies of the address routes (design check of #2507). The characters, lengths, countries and phone numbers are
 * checked as for the book of today (`PostalInput`); the postal code is also checked where a country has a fixed format.
 */
final readonly class AddressInput
{
    /** How many ids one share may name, for the schema of the route. */
    public const int SHARE_MAX = PersonBook::SHARE_LIMIT;

    private const string POSTAL_CODE = 'postalCode';

    private const array CODES = [
        '\d{5}'                            => ['DE', 'ES', 'FI', 'FR', 'IT'],
        '\d{4}'                            => ['AT', 'BE', 'CH', 'DK', 'HU', 'LU', 'NO', 'SI'],
        '\d{4} ?[A-Z]{2}'                  => ['NL'],
        '\d{2}-\d{3}'                      => ['PL'],
        '\d{4}-\d{3}'                      => ['PT'],
        '\d{3} ?\d{2}'                     => ['CZ', 'GR', 'SE', 'SK'],
        '[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}' => ['GB'],
        '[A-Z]\d[\dW] ?[A-Z\d]{4}'         => ['IE'],
        '\d{5}(-\d{4})?'                   => ['US'],
        '[A-Z]\d[A-Z] ?\d[A-Z]\d'          => ['CA'],
    ];

    private const string ANY_CODE = '[A-Z0-9][A-Z0-9 -]*';

    public function __construct(private PostalInput $input)
    {
    }

    /**
     * The revision a write names, and the rest of the body.
     *
     * @param array<array-key, mixed> $body
     *
     * @return array{0: int, 1: array<array-key, mixed>}
     */
    public function versioned(array $body): array
    {
        $version = PersonInput::version(array_intersect_key($body, ['version' => true]));
        unset($body['version']);

        return [$version, $body];
    }

    /**
     * A whole postal value: the fields of a new address, or the stored ones with the change laid over them. `null`
     * clears a field like the empty string. Whether a postal code is there and has the right format is checked when the
     * code or the country differs from `$before`, so an address stored under an earlier rule can still be changed
     * elsewhere.
     *
     * @param array<array-key, mixed> $fields
     */
    public function postal(array $fields, ?PostalAddress $before = null): PostalAddress
    {
        $fields = array_map(static fn (mixed $value): mixed => $value ?? '', $fields);
        $country = \is_string($fields['country'] ?? null) ? $fields['country'] : '';
        $code = \is_string($fields[self::POSTAL_CODE] ?? null) ? mb_trim($fields[self::POSTAL_CODE]) : null;
        $unchanged = $before instanceof PostalAddress && $before->postalCode === $code && $before->country === $country;
        // A postal code is required only where the table above knows its format; elsewhere it is optional.
        $required = self::ANY_CODE === $this->codeOf($country) || ($unchanged && '' === $code)
            ? array_values(array_diff(PostalAddress::REQUIRED, [self::POSTAL_CODE]))
            : PostalAddress::REQUIRED;
        $named = \is_string($fields['company'] ?? null) && '' !== mb_trim($fields['company']);
        $values = $this->input->read($fields, PostalAddress::LIMITS, $named ? array_values(array_diff($required, ['lastName'])) : $required);

        if (!$unchanged && '' !== $values[self::POSTAL_CODE] && 1 !== preg_match('/^(?:' . $this->codeOf($values['country']) . ')$/Di', $values[self::POSTAL_CODE])) {
            throw new Rejected(Rejection::Validation, violations: [['field' => self::POSTAL_CODE, 'code' => 'invalid']]);
        }

        return PostalAddress::of($values);
    }

    /**
     * R-31-66: `{"for": [...]}` with `billing`, `shipping` or both.
     *
     * @param array<array-key, mixed> $body without the version
     *
     * @return list<string>
     */
    public function roles(array $body): array
    {
        $roles = $body['for'] ?? null;

        if (['for'] !== array_keys($body) || !\is_array($roles) || !array_is_list($roles) || [] === $roles) {
            throw $this->invalid('for');
        }
        $chosen = [];

        foreach ($roles as $role) {
            if (!\is_string($role) || !\in_array($role, PersonBook::ROLES, true) || \in_array($role, $chosen, true)) {
                throw $this->invalid('for');
            }
            $chosen[] = $role;
        }

        return $chosen;
    }

    /**
     * The share body (R-31-73, R-31-105, R-31-131): `{revision, personIds, company, addressIds, contactIds}` and nothing else, with something
     * chosen.
     *
     * @param array<array-key, mixed> $body
     *
     * @return array{revision: int, personIds: list<string>, company: bool, addressIds: list<string>, contactIds: list<string>}
     */
    public function share(array $body): array
    {
        if ([] !== array_diff(array_keys($body), ['revision', 'personIds', 'company', 'addressIds', 'contactIds'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $revision = $body['revision'] ?? null;
        $company = $body['company'] ?? null;

        if (!\is_int($revision) || $revision < 1) {
            throw $this->invalid('revision');
        }
        $persons = $this->chosen('personIds', $body['personIds'] ?? null);

        if (!\is_bool($company)) {
            throw $this->invalid('company');
        }
        $addresses = $this->chosen('addressIds', $body['addressIds'] ?? null);
        $contacts = $this->chosen('contactIds', $body['contactIds'] ?? null);

        return [] === $persons && !$company && [] === $addresses && [] === $contacts
            ? throw $this->invalid('addressIds') : ['revision' => $revision, 'personIds' => $persons, 'company' => $company, 'addressIds' => $addresses, 'contactIds' => $contacts];
    }

    /** @return list<string> */
    private function chosen(string $field, mixed $ids): array
    {
        if (!\is_array($ids) || !array_is_list($ids) || \count($ids) > self::SHARE_MAX) {
            throw $this->invalid($field);
        }
        $chosen = [];

        foreach ($ids as $id) {
            if (!\is_string($id) || !Uuid::isValid($id) || \in_array(strtolower($id), $chosen, true)) {
                throw $this->invalid($field);
            }
            $chosen[] = strtolower($id);
        }

        return $chosen;
    }

    private function codeOf(string $country): string
    {
        foreach (self::CODES as $pattern => $countries) {
            if (\in_array($country, $countries, true)) {
                return $pattern;
            }
        }

        return self::ANY_CODE;
    }

    private function invalid(string $field): Rejected
    {
        return new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => 'invalid']]);
    }
}
