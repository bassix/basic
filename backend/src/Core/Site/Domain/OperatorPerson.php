<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

use App\Core\Shared\Domain\ComposedText;

/** A person the operator names: {name, address?, email?, phone?}, or the owner again ({sameAs: "owner"}, not for the owner). */
final readonly class OperatorPerson
{
    public string $name;

    public function __construct(string $name, public ?string $address = null, public ?string $email = null, public ?string $phone = null, public bool $sameAsOwner = false)
    {
        $this->name = ComposedText::of($name);
        $violations = OperatorValidation::values(['contactPerson' => $this->toArray()]);

        if ([] !== $violations) {
            throw new OperatorInvalid($violations);
        }
    }

    public static function sameAsOwner(): self
    {
        return new self('', sameAsOwner: true);
    }

    /** @param array<string, string>|null $person a person of a checked record */
    public static function of(?array $person): ?self
    {
        return null === $person ? null : (['sameAs' => 'owner'] === $person ? self::sameAsOwner() : new self($person['name'] ?? '', $person['address'] ?? null, $person['email'] ?? null, $person['phone'] ?? null));
    }

    /** @return array<string, string> */
    public function toArray(): array
    {
        return $this->sameAsOwner ? ['sameAs' => 'owner'] : ['name' => $this->name, ...array_filter(['address' => $this->address, 'email' => $this->email, 'phone' => $this->phone], static fn (?string $member): bool => null !== $member)];
    }
}
