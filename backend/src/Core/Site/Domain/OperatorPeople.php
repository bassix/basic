<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

/** The persons the legal notice names: owner, representatives, contact person and, for editorial offerings, the responsible person. */
final readonly class OperatorPeople
{
    /** @param list<OperatorPerson> $representatives */
    public function __construct(
        public OperatorPerson $owner,
        public array $representatives,
        public OperatorPerson $contactPerson,
        public ?OperatorPerson $responsiblePerson = null,
        public ?string $responsibleAddress = null,
    ) {
        $violations = OperatorValidation::values($this->fields());

        if ([] !== $violations) {
            throw new OperatorInvalid($violations);
        }
    }

    /** @return array<string, mixed> the properties of the operator that these persons hold */
    public function fields(): array
    {
        return [
            'owner'              => $this->owner->toArray(),
            'representatives'    => array_map(static fn (OperatorPerson $person): array => $person->toArray(), $this->representatives),
            'contactPerson'      => $this->contactPerson->toArray(),
            'responsiblePerson'  => $this->responsiblePerson?->toArray(),
            'responsibleAddress' => $this->responsibleAddress,
        ];
    }
}
