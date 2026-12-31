<?php

declare(strict_types=1);

namespace App\Core\Customers\Application;

use App\Core\Customers\Domain\Address;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\ComposedText;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

final readonly class PostalInput
{
    public function __construct(#[Autowire('%kernel.project_dir%/../frontend/libs/core/contexts/customers/countries.json')] private string $countries)
    {
    }

    /** Keep the existing spaced display form for both address and contact numbers. */
    public static function telephone(string $value): string
    {
        return mb_trim(str_replace(['/', '.'], ' ', $value));
    }

    /**
     * @param array<array-key,mixed> $input
     * @param array<string,int>      $limits   longest value by field, the accepted members; the book of today by default
     * @param list<string>           $required
     *
     * @return array<string,string>
     */
    public function read(array $input, array $limits = Address::LIMITS, array $required = ['name', 'street', 'postalCode', 'city', 'country']): array
    {
        if ([] !== array_diff_key($input, $limits)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $countries = json_decode((string) file_get_contents($this->countries), true, 3, JSON_THROW_ON_ERROR);
        $values = $errors = [];

        foreach ($limits as $field => $limit) {
            $raw = array_key_exists($field, $input) ? $input[$field] : '';
            $value = is_string($raw) ? mb_trim($raw) : '';
            $composed = in_array($field, ['name', 'firstName', 'lastName', 'company'], true) ? ComposedText::of($value) : $value;
            $code = match (true) {
                !is_string($raw)                                                           => 'invalid',
                1 === preg_match('/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u', $raw)                    => 'control',
                '' === $value && in_array($field, $required, true)                         => 'required',
                'country' === $field && !in_array($raw, $countries, true)                  => 'invalid',
                mb_strlen($value) > $limit || mb_strlen($composed) > $limit                => 'too_long',
                'phone' === $field && 1 !== preg_match('~^\+?[0-9 ()/.-]*$~D', $value)     => 'invalid',
                'phone' === $field && '' !== $value && 1 !== preg_match('/[0-9]/', $value) => 'digits',
                default                                                                    => null,
            };

            if (null !== $code) {
                $errors[] = ['field' => $field, 'code' => $code];
            }
            $values[$field] = 'phone' === $field ? self::telephone($composed) : $composed;
        }

        if ([] !== $errors) {
            throw new Rejected(Rejection::Validation, violations: $errors);
        }

        return $values;
    }
}
