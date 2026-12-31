<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/**
 * The postal value of an address (plan 31, R-31-137). It is immutable, so whoever holds one, an order for example, keeps
 * exactly what it was copied with (R-31-68). Absent parts are the empty string.
 */
final readonly class PostalAddress
{
    /** Longest accepted value by field, in the order of the form. */
    public const array LIMITS = ['firstName' => 100, 'lastName' => 100, 'company' => 100, 'street' => 100, 'line2' => 100, 'postalCode' => 20, 'city' => 100, 'region' => 100, 'country' => 2, 'phone' => 30];

    /** With a company the last name can be missing: one of the two is enough, for both kinds of customer. */
    public const array REQUIRED = ['lastName', 'street', 'postalCode', 'city', 'country'];

    public function __construct(
        public string $firstName,
        public string $lastName,
        public string $company,
        public string $street,
        public string $line2,
        public string $postalCode,
        public string $city,
        public string $region,
        public string $country,
        public string $phone,
    ) {
    }

    /** @param array<array-key, mixed> $values by field name; an absent or unknown value reads as empty */
    public static function of(array $values): self
    {
        $text = static fn (string $field): string => \is_string($values[$field] ?? null) ? $values[$field] : '';

        return new self(
            $text('firstName'),
            $text('lastName'),
            $text('company'),
            $text('street'),
            $text('line2'),
            $text('postalCode'),
            $text('city'),
            $text('region'),
            $text('country'),
            $text('phone'),
        );
    }

    /** @return array<string, string> */
    public function values(): array
    {
        return [
            'firstName'  => $this->firstName,
            'lastName'   => $this->lastName,
            'company'    => $this->company,
            'street'     => $this->street,
            'line2'      => $this->line2,
            'postalCode' => $this->postalCode,
            'city'       => $this->city,
            'region'     => $this->region,
            'country'    => $this->country,
            'phone'      => $this->phone,
        ];
    }
}
