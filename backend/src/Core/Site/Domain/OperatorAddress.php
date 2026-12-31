<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

/** The postal address of the operator. The form is checked here; that a complete operator has one is the matrix' duty. */
final readonly class OperatorAddress
{
    public function __construct(
        public string $street,
        public string $houseNumber,
        public string $postalCode,
        public string $city,
        public string $countryCode,
        public ?string $addressSuffix = null,
        public ?string $region = null,
    ) {
        $violations = OperatorValidation::values($this->fields());

        if ([] !== $violations) {
            throw new OperatorInvalid($violations);
        }
    }

    /** @return array<string, string|null> the properties of the operator that this address holds */
    public function fields(): array
    {
        return ['street' => $this->street, 'houseNumber' => $this->houseNumber, 'addressSuffix' => $this->addressSuffix, 'postalCode' => $this->postalCode, 'city' => $this->city, 'region' => $this->region, 'countryCode' => $this->countryCode];
    }
}
