<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

use App\Core\Shared\Domain\ComposedText;

/** Optional website developer credit. Phone and e-mail leave the public mapper only as masked contacts. */
final readonly class OperatorDeveloper
{
    public ?string $company;

    public function __construct(
        ?string $company = null,
        public ?string $street = null,
        public ?string $postalCode = null,
        public ?string $city = null,
        public ?string $countryCode = null,
        public ?string $phone = null,
        public ?string $email = null,
        public ?string $url = null,
    ) {
        $violations = OperatorValidation::values($this->fieldsFor($company));

        if ([] !== $violations) {
            throw new OperatorInvalid($violations);
        }

        $this->company = null === $company ? null : ComposedText::of($company);
    }

    /** @return array<string, string|null> */
    public function fields(): array
    {
        return $this->fieldsFor($this->company);
    }

    /** @return array<string, string|null> */
    private function fieldsFor(?string $company): array
    {
        return [
            'developerCompany'     => $company,
            'developerStreet'      => $this->street,
            'developerPostalCode'  => $this->postalCode,
            'developerCity'        => $this->city,
            'developerCountryCode' => $this->countryCode,
            'developerPhone'       => $this->phone,
            'developerEmail'       => $this->email,
            'developerUrl'         => $this->url,
        ];
    }
}
