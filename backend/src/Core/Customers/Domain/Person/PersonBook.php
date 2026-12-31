<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/**
 * The address book of one customer: the addresses, oldest first by creation and id, and the two default pointers
 * (plan 31, R-31-61 to R-31-67). A pointer names an address of this book or nothing.
 */
final readonly class PersonBook
{
    /** How many addresses one side works with (R-31-63). */
    public const int LIMIT = 50;

    /** How many ids one share may name. The book itself has no bound on hidden rows the customer would learn of. */
    public const int SHARE_LIMIT = 20 * self::LIMIT;

    public const string BILLING = 'billing';

    public const string SHIPPING = 'shipping';

    public const array ROLES = [self::BILLING, self::SHIPPING];

    /** @param list<PersonAddress> $addresses ordered by creation time, then id */
    public function __construct(public array $addresses, public ?string $billing, public ?string $shipping)
    {
    }

    /**
     * Whether `$by` may add nothing more. The customer is counted by what they see and by nothing else, so a refusal
     * never tells that there are hidden addresses; staff are counted by every row (#2507).
     */
    public function full(Source $by): bool
    {
        $counted = Source::Staff === $by ? $this : $this->forHolder();

        return \count($counted->addresses) >= self::LIMIT;
    }

    public function find(string $id): ?PersonAddress
    {
        foreach ($this->addresses as $address) {
            if ($address->id === $id) {
                return $address;
            }
        }

        return null;
    }

    /**
     * What the customer sees (R-31-70 to R-31-72): hidden rows do not exist here, and a pointer at one reads as none.
     */
    public function forHolder(): self
    {
        $seen = array_values(array_filter($this->addresses, static fn (PersonAddress $address): bool => $address->visibleToHolder()));
        $ids = array_map(static fn (PersonAddress $address): string => $address->id, $seen);
        $pointer = static fn (?string $id): ?string => \in_array($id, $ids, true) ? $id : null;

        return new self($seen, $pointer($this->billing), $pointer($this->shipping));
    }

    /**
     * R-31-65: the first address of the book becomes both defaults. An address of the customer also takes each role in
     * which they see no default, also when a hidden address holds it.
     */
    public function added(PersonAddress $address): self
    {
        $all = [...$this->addresses, $address];

        if ([] === $this->addresses) {
            return new self($all, $address->id, $address->id);
        }

        if (Source::Staff === $address->source) {
            return new self($all, $this->billing, $this->shipping);
        }
        $seen = $this->forHolder();

        return new self($all, null === $seen->billing ? $address->id : $this->billing, null === $seen->shipping ? $address->id : $this->shipping);
    }

    /** @param list<string> $roles values of ROLES */
    public function withDefault(string $id, array $roles): self
    {
        return new self(
            $this->addresses,
            \in_array(self::BILLING, $roles, true) ? $id : $this->billing,
            \in_array(self::SHIPPING, $roles, true) ? $id : $this->shipping,
        );
    }

    /**
     * R-31-67: each role the removed address held moves to the oldest address the customer sees, only without one to
     * the oldest of all, or to none. Whoever removes it, so the customer keeps a default as long as they see one.
     */
    public function without(string $id): self
    {
        $rest = array_values(array_filter($this->addresses, static fn (PersonAddress $address): bool => $address->id !== $id));
        $seen = array_values(array_filter($rest, static fn (PersonAddress $address): bool => $address->visibleToHolder()));
        $next = ($seen[0] ?? $rest[0] ?? null)?->id;

        return new self($rest, $this->billing === $id ? $next : $this->billing, $this->shipping === $id ? $next : $this->shipping);
    }
}
