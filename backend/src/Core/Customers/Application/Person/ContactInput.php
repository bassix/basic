<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Application\PostalInput;
use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\ContactKind;
use App\Core\Customers\Domain\Person\PostalAddress;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\Uid\Uuid;

/**
 * What staff and the customer may write on a contact detail (plan 31, R-31-119 and 25.6). An e-mail value follows the rule
 * of a person's address, a number that of a postal telephone. Nothing here reads the database.
 *
 * @phpstan-type Detail array{kind: ContactKind, value: string, label: ?string}
 */
final readonly class ContactInput
{
    /** How many a new customer can bring with it. */
    public const int INITIAL_MAX = 5;

    private const array FIELDS = ['kind', 'value', 'label'];

    private const string LIST = 'contacts';

    /**
     * A new contact detail: kind, value and an optional label.
     *
     * @param array<array-key, mixed> $fields
     *
     * @return Detail
     */
    public static function detail(array $fields): array
    {
        $violations = [];
        $detail = self::read($fields, $violations, '');

        return $detail ?? throw new Rejected(Rejection::Validation, violations: $violations);
    }

    /**
     * A partial change of `$before`: what is not sent stays, and the whole value is checked by its resulting kind.
     *
     * @param array<array-key, mixed> $fields
     *
     * @return Detail
     */
    public static function changed(array $fields, ContactDetail $before): array
    {
        return self::detail($fields + ['kind' => $before->kind->value, 'value' => $before->value, 'label' => $before->label]);
    }

    /**
     * The contact details of a new customer, the member `contacts`; absent or null means none.
     *
     * @param list<array<string, string>> $violations
     *
     * @return list<Detail>
     */
    public static function initial(mixed $raw, array &$violations): array
    {
        if (null === $raw) {
            return [];
        }

        if (!\is_array($raw) || !array_is_list($raw)) {
            $violations[] = ['field' => self::LIST, 'code' => 'invalid'];

            return [];
        }

        if (\count($raw) > self::INITIAL_MAX) {
            $violations[] = ['field' => self::LIST, 'code' => 'limit'];

            return [];
        }
        $details = [];

        foreach ($raw as $index => $item) {
            $fields = $item instanceof \stdClass ? (array) $item : $item;
            $field = self::LIST . '.' . $index;

            if (!\is_array($fields)) {
                $violations[] = ['field' => $field, 'code' => 'invalid'];

                continue;
            }
            $detail = self::read($fields, $violations, $field . '.');

            if (null !== $detail) {
                $details[] = $detail;
            }
        }

        return $details;
    }

    /** The id of the person a new contact detail is of, null for the customer's. */
    public static function person(mixed $raw): ?PersonId
    {
        if (null === $raw) {
            return null;
        }

        return \is_string($raw) && Uuid::isValid($raw)
            ? new PersonId(strtolower($raw))
            : throw new Rejected(Rejection::Validation, violations: [['field' => 'personId', 'code' => 'invalid']]);
    }

    /**
     * @param array<array-key, mixed>     $fields
     * @param list<array<string, string>> $violations
     *
     * @return Detail|null null when a field is refused
     */
    private static function read(array $fields, array &$violations, string $prefix): ?array
    {
        if ([] !== array_diff(array_keys($fields), self::FIELDS)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $found = \count($violations);
        $kind = \is_string($fields['kind'] ?? null) ? ContactKind::tryFrom($fields['kind']) : null;

        if (!$kind instanceof ContactKind) {
            $violations[] = ['field' => $prefix . 'kind', 'code' => 'invalid'];
        }
        $value = $kind instanceof ContactKind ? self::value($kind, $fields['value'] ?? null, $violations, $prefix . 'value') : null;
        $label = PersonInput::text($prefix . 'label', $fields['label'] ?? null, ContactDetail::LABEL_MAX, $violations);

        return null === $value || !$kind instanceof ContactKind || \count($violations) > $found ? null : ['kind' => $kind, 'value' => $value, 'label' => $label];
    }

    /** @param list<array<string, string>> $violations */
    private static function value(ContactKind $kind, mixed $raw, array &$violations, string $field): ?string
    {
        if (null === $raw || (\is_string($raw) && '' === mb_trim($raw))) {
            $violations[] = ['field' => $field, 'code' => 'required'];

            return null;
        }

        if (ContactKind::Email === $kind) {
            $address = \is_string($raw) ? PersonInput::normalizedAddress($raw) : null;

            if (null === $address) {
                $violations[] = ['field' => $field, 'code' => 'invalid'];
            }

            return $address;
        }
        $number = PersonInput::text($field, $raw, PostalAddress::LIMITS['phone'], $violations);

        if (null === $number) {
            return null;
        }
        $code = match (true) {
            1 !== preg_match('~^\+?[0-9 ()/.-]*$~D', $number) => 'invalid',
            1 !== preg_match('/[0-9]/', $number)              => 'digits',
            default                                           => null,
        };

        if (null !== $code) {
            $violations[] = ['field' => $field, 'code' => $code];

            return null;
        }

        return PostalInput::telephone($number);
    }
}
