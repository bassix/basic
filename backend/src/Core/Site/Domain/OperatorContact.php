<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

/** The public contact channels. They leave the server only as masked parts; the website is public plain text. */
final readonly class OperatorContact
{
    public function __construct(
        public string $email,
        public string $phone,
        public ?string $mobile = null,
        public ?string $whatsapp = null,
        public ?string $fax = null,
        public ?string $website = null,
    ) {
        $violations = OperatorValidation::values($this->fields());

        if ([] !== $violations) {
            throw new OperatorInvalid($violations);
        }
    }

    /** @return array<string, string|null> the properties of the operator that this contact holds */
    public function fields(): array
    {
        return ['publicEmail' => $this->email, 'publicPhone' => $this->phone, 'mobile' => $this->mobile, 'whatsapp' => $this->whatsapp, 'fax' => $this->fax, 'website' => $this->website];
    }
}
