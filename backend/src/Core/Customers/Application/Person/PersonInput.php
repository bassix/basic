<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\ContactKind;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\VatId;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;

/**
 * What staff may write on a customer and its main person (plan 31, 25.6). A member outside the list is 422 `invalid_request`,
 * also the server-managed ones (`status`, `revision`, `source`, `sharedAt`, `verifiedAt`); a refused value is 422 `validation`
 * with one violation per field, named without the member it stands in. Nothing here reads the database.
 *
 * @phpstan-import-type Company from Customer
 *
 * @phpstan-type Somebody array{email: ?string, firstName: ?string, lastName: ?string, function?: ?string, locale: string}
 * @phpstan-type PersonChanges array{email?: ?string, firstName?: ?string, lastName?: ?string, function?: ?string, locale?: string}
 * @phpstan-type CompanyChanges array{kind?: CustomerKind, companyName?: ?string, vatId?: ?string}
 * @phpstan-type Values array{kind: CustomerKind, companyName: ?string, vatId: ?string, mainPerson: ?Somebody, contacts: list<array{kind: ContactKind, value: string, label: ?string}>}
 */
final readonly class PersonInput
{
    /** The member of the address, the same word as the kind of a contact detail. */
    public const string ADDRESS = ContactKind::Email->value;

    public const int NAME_MAX = Person::NAME_MAX;

    public const int COMPANY_MAX = Customer::COMPANY_MAX;

    public const int VAT_MAX = VatId::MAX;

    public const array KINDS = ['person', 'company'];

    public const array LOCALES = Person::LOCALES;

    public const string MAIN = 'mainPerson';

    private const array COMPANY_FIELDS = ['kind', 'companyName', 'vatId'];

    private const array NAME_FIELDS = ['firstName', 'lastName', 'locale'];

    private const array PERSON_FIELDS = [self::ADDRESS, ...self::NAME_FIELDS, 'function'];

    private const string CONTROL = '/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u';

    public function __construct(private SiteLanguages $languages)
    {
    }

    /**
     * A new customer: a private one with its person, or a company, which can come without one. The kind is `person` when the
     * body names none and no company name.
     *
     * @param array<array-key, mixed> $body
     *
     * @return Values
     */
    public function forCreate(array $body): array
    {
        self::onlyMembers($body, [...self::COMPANY_FIELDS, self::MAIN, 'contacts']);
        $violations = [];
        $company = $this->companyChanges($body, $violations);
        // Only a company can omit the person entirely.
        $named = isset($company['companyName']) || isset($company['vatId']);
        $ofCompany = CustomerKind::Company === ($company['kind'] ?? ($named ? CustomerKind::Company : CustomerKind::Person));
        $main = $this->inner($body[self::MAIN] ?? null);
        $person = null;

        if (null !== $main) {
            $person = $this->somebody($main, $ofCompany || !$this->isEmpty($main['lastName'] ?? null), $violations);
        } elseif (isset($body[self::MAIN])) {
            $violations[] = ['field' => self::MAIN, 'code' => 'invalid'];
        }
        $contacts = ContactInput::initial($body['contacts'] ?? null, $violations);
        $block = [] === $violations ? self::company(['kind' => CustomerKind::Person, 'companyName' => null, 'vatId' => null], $company) : null;

        if (null !== $block && !$ofCompany && null === $person) {
            $violations[] = ['field' => self::ADDRESS, 'code' => 'required'];
        }

        if ([] !== $violations || null === $block) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }

        /** @var ?Somebody $accepted a refused address or language left a violation above */
        $accepted = $person;

        return $block + [self::MAIN => $accepted, 'contacts' => $contacts];
    }

    /**
     * A whole person from its fields: the first person of a company that has none (R-31-139), who may be without an address,
     * or the one of a registration.
     *
     * @param array<array-key, mixed> $fields
     *
     * @return Somebody
     */
    public function person(array $fields, bool $ofCompany = false): array
    {
        $violations = [];
        $person = $this->somebody($fields, $ofCompany, $violations);

        if ([] !== $violations) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }

        /** @var Somebody $accepted a refused address or language left a violation above */
        $accepted = $person;

        return $accepted;
    }

    /**
     * A partial change: the version the client saw plus at least one field; an absent field stays.
     *
     * @param array<array-key, mixed> $body
     *
     * @return array{0: int, 1: CompanyChanges, 2: PersonChanges}
     */
    public function forChange(array $body): array
    {
        self::onlyMembers($body, ['version', ...self::COMPANY_FIELDS, self::MAIN]);
        $sent = \array_key_exists(self::MAIN, $body);
        $main = $sent ? $this->inner($body[self::MAIN]) : [];
        $violations = [];

        if (null === $main || ($sent && [] === $main)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => self::MAIN, 'code' => 'invalid']]);
        }

        return $this->changes($body, $main, self::PERSON_FIELDS, $violations);
    }

    /**
     * The person's own change (plan 31, R-31-117, R-31-133): name and language, and the company under `customer`. The address
     * changes only through the confirmed e-mail change; a body with `email` is refused like any unknown member.
     *
     * @param array<array-key, mixed> $body
     *
     * @return array{0: int, 1: CompanyChanges, 2: PersonChanges}
     */
    public function forOwnChange(array $body): array
    {
        self::onlyMembers($body, ['version', 'customer', ...self::NAME_FIELDS]);
        $sent = \array_key_exists('customer', $body);
        $company = $sent ? $this->inner($body['customer']) : [];
        $violations = [];

        if (null === $company || ($sent && [] === $company)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'customer', 'code' => 'invalid']]);
        }
        self::onlyMembers($company, self::COMPANY_FIELDS);

        return $this->changes(array_intersect_key($body, ['version' => true]) + $company, array_intersect_key($body, array_flip(self::NAME_FIELDS)), self::NAME_FIELDS, $violations);
    }

    /**
     * Kind, company name and VAT id after a change (R-31-110, R-31-133). A company name or a VAT id makes a company unless the
     * body says otherwise, and a private customer has neither.
     *
     * @param Company        $before
     * @param CompanyChanges $changes
     *
     * @return Company
     *
     * @throws Rejected 422
     */
    public static function company(array $before, array $changes): array
    {
        $named = isset($changes['companyName']) || isset($changes['vatId']);

        if (CustomerKind::Person === ($changes['kind'] ?? ($named ? CustomerKind::Company : $before['kind']))) {
            return $named
                ? throw new Rejected(Rejection::Validation, violations: [['field' => isset($changes['companyName']) ? 'companyName' : 'vatId', 'code' => 'invalid']]) : ['kind' => CustomerKind::Person, 'companyName' => null, 'vatId' => null];
        }
        $after = array_intersect_key($changes, ['companyName' => true, 'vatId' => true]) + $before;

        return null === $after['companyName']
            ? throw new Rejected(Rejection::Validation, violations: [['field' => 'companyName', 'code' => 'required']]) : ['kind' => CustomerKind::Company, 'companyName' => $after['companyName'], 'vatId' => $after['vatId']];
    }

    /**
     * The body of trash, restore and delete: `{version}` and nothing else.
     *
     * @param array<array-key, mixed> $body
     */
    public static function version(array $body): int
    {
        self::onlyMembers($body, ['version']);
        $violations = [];
        $version = self::versionOf($body, $violations);

        return $version ?? throw new Rejected(Rejection::Validation, violations: $violations);
    }

    /**
     * The one rule for an address that somebody types in for a customer: registration, change of the address, entry and
     * invitation by staff. `EmailAddress` is shared with staff accounts and every sign-in and stays wider.
     *
     * @return ?string the stored form, or null for an address that is refused
     */
    public static function normalizedAddress(string $raw): ?string
    {
        // A line break or another control character never reaches the normalization, which would drop it silently. A
        // quoted local part has any number of spellings for one mailbox, each with windows of its own.
        if (1 === preg_match(self::CONTROL, trim($raw, ' ')) || str_contains($raw, '"')) {
            return null;
        }

        try {
            $address = EmailAddress::fromString($raw)->value;
        } catch (InvalidEmailAddress) {
            return null;
        }

        // A later invitation must reach it: an address the mail layer refuses is refused here.
        return MailConfiguration::isAddress($address) ? $address : null;
    }

    /**
     * Trimmed text without control or format characters; null and the empty text clear the field.
     *
     * @param list<array<string, string>> $violations
     */
    public static function text(string $field, mixed $raw, int $limit, array &$violations): ?string
    {
        if (null === $raw) {
            return null;
        }
        $value = \is_string($raw) && 1 === preg_match('//u', $raw) ? mb_trim($raw) : null;
        $composed = null === $value ? null : ComposedText::of($value);
        $code = match (true) {
            null === $value                                                   => 'invalid',
            1 === preg_match(self::CONTROL, $value)                           => 'control',
            mb_strlen($value) > $limit || mb_strlen($composed ?? '') > $limit => 'too_long',
            default                                                           => null,
        };

        if (null !== $code) {
            $violations[] = ['field' => $field, 'code' => $code];

            return null;
        }

        return '' === $composed ? null : $composed;
    }

    /**
     * @param array<array-key, mixed>     $body       `version` and the company fields
     * @param array<array-key, mixed>     $person
     * @param list<string>                $allowed    the fields of the person
     * @param list<array<string, string>> $violations
     *
     * @return array{0: int, 1: CompanyChanges, 2: PersonChanges}
     */
    private function changes(array $body, array $person, array $allowed, array $violations): array
    {
        self::onlyMembers($person, $allowed);

        if ([] === $person && [] === array_intersect(self::COMPANY_FIELDS, array_keys($body))) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $version = self::versionOf($body, $violations);
        $company = $this->companyChanges($body, $violations);
        $changes = [];

        foreach (array_keys($person) as $field) {
            $changes[$field] = match ($field) {
                // Cleared; whether this person can be without one is decided with what is stored (R-31-113).
                self::ADDRESS => $this->isEmpty($person[$field]) ? null : $this->address($person[$field], $violations),
                'locale'      => $this->locale($person[$field], $violations),
                default       => $this->name((string) $field, $person[$field], $violations),
            };
        }

        if ([] !== $violations || null === $version) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }

        /** @var PersonChanges $accepted a refused address or language left a violation above */
        $accepted = $changes;

        return [$version, $company, $accepted];
    }

    /**
     * @param array<array-key, mixed>     $body
     * @param list<array<string, string>> $violations
     *
     * @return CompanyChanges
     */
    private function companyChanges(array $body, array &$violations): array
    {
        $changes = [];

        if (\array_key_exists('kind', $body)) {
            $kind = \is_string($body['kind']) ? CustomerKind::tryFrom($body['kind']) : null;

            if ($kind instanceof CustomerKind) {
                $changes['kind'] = $kind;
            } else {
                $violations[] = ['field' => 'kind', 'code' => 'invalid'];
            }
        }

        if (\array_key_exists('companyName', $body)) {
            $changes['companyName'] = self::text('companyName', $body['companyName'], self::COMPANY_MAX, $violations);
        }

        if (\array_key_exists('vatId', $body)) {
            $changes['vatId'] = $this->vatId($body['vatId'], $violations);
        }

        return $changes;
    }

    /**
     * An object inside the body. The staff routes leave it an object, so that `{"0": "x"}` never passes for a list (`JsonBody`);
     * the customer area decodes it to an array. Null for anything else.
     *
     * @return array<array-key, mixed>|null
     */
    private function inner(mixed $value): ?array
    {
        $fields = $value instanceof \stdClass ? (array) $value : $value;

        return \is_array($fields) && ([] === $fields || !array_is_list($fields)) ? $fields : null;
    }

    /**
     * @param array<array-key, mixed>     $fields
     * @param bool                        $allowMissingAddress staff may enter just a surname (R-31-113)
     * @param list<array<string, string>> $violations
     *
     * @return array{email: ?string, firstName: ?string, lastName: ?string, function?: ?string, locale: ?string}
     */
    private function somebody(array $fields, bool $allowMissingAddress, array &$violations): array
    {
        self::onlyMembers($fields, self::PERSON_FIELDS);
        $without = $allowMissingAddress && $this->isEmpty($fields[self::ADDRESS] ?? null);
        $person = [
            self::ADDRESS => $without ? null : $this->address($fields[self::ADDRESS] ?? null, $violations),
            'firstName'   => $this->name('firstName', $fields['firstName'] ?? null, $violations),
            'lastName'    => $this->name('lastName', $fields['lastName'] ?? null, $violations),
            'locale'      => \array_key_exists('locale', $fields) ? $this->locale($fields['locale'], $violations) : $this->defaultLocale(),
        ];

        if (array_key_exists('function', $fields)) {
            $person['function'] = $this->name('function', $fields['function'], $violations);
        }

        if ($without && null === $person['lastName'] && !\in_array('lastName', array_column($violations, 'field'), true)) {
            $violations[] = ['field' => 'lastName', 'code' => 'required'];
        }

        return $person;
    }

    private function isEmpty(mixed $value): bool
    {
        return null === $value || (\is_string($value) && '' === trim($value));
    }

    /** @param list<array<string, string>> $violations */
    private function vatId(mixed $raw, array &$violations): ?string
    {
        // Longer than the stored form, because separators are allowed and dropped.
        $typed = self::text('vatId', $raw, 2 * self::VAT_MAX, $violations);
        $value = null === $typed ? null : VatId::normalized($typed);

        if (null !== $typed && null === $value) {
            $violations[] = ['field' => 'vatId', 'code' => 'vat_format'];
        }

        return $value;
    }

    /**
     * @param array<array-key, mixed> $body
     * @param list<string>            $allowed
     */
    private static function onlyMembers(array $body, array $allowed): void
    {
        if ([] !== array_diff(array_keys($body), $allowed)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
    }

    /**
     * @param array<array-key, mixed>     $body
     * @param list<array<string, string>> $violations
     */
    private static function versionOf(array $body, array &$violations): ?int
    {
        $version = $body['version'] ?? null;

        if (\is_int($version) && $version >= 1) {
            return $version;
        }
        $violations[] = ['field' => 'version', 'code' => 'invalid'];

        return null;
    }

    /** @param list<array<string, string>> $violations */
    private function address(mixed $raw, array &$violations): ?string
    {
        if (!\is_string($raw) || '' === trim($raw)) {
            $violations[] = ['field' => self::ADDRESS, 'code' => null === $raw || \is_string($raw) ? 'required' : 'invalid'];

            return null;
        }

        $address = self::normalizedAddress($raw);

        if (null === $address) {
            $violations[] = ['field' => self::ADDRESS, 'code' => 'invalid'];
        }

        return $address;
    }

    /** @param list<array<string, string>> $violations */
    private function name(string $field, mixed $raw, array &$violations): ?string
    {
        return self::text($field, $raw, Person::NAME_MAX, $violations);
    }

    /** @param list<array<string, string>> $violations */
    private function locale(mixed $raw, array &$violations): ?string
    {
        if (\is_string($raw) && \in_array($raw, Person::LOCALES, true)) {
            return $raw;
        }
        $violations[] = ['field' => 'locale', 'code' => 'invalid'];

        return null;
    }

    private function defaultLocale(): string
    {
        $first = $this->languages->first();

        return null !== $first && \in_array($first, Person::LOCALES, true) ? $first : 'en';
    }
}
