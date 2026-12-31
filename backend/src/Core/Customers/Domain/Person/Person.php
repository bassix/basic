<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/**
 * Somebody of a customer (plan 31, 4.1): one normalized e-mail address identifies them over all customers (R-31-113), an
 * account is optional. The address arrives normalized. A change of a person counts in the revision of the customer.
 *
 * `profileSource` and `sharedAt` speak of the name: who entered it, and whether staff showed it to the person. `heldSince` is
 * the moment staff gave this person the present address, null for since ever: what is older belongs to a former holder of
 * the record and is nothing for whoever reads this mailbox (R-31-132). `verifiedAt` says nothing about that.
 */
final readonly class Person
{
    public const int LIMIT = 50;

    public const int NAME_MAX = 100;

    public const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    public function __construct(
        public string $id,
        public string $customerId,
        public ?string $email,
        public ?string $firstName,
        public ?string $lastName,
        public string $locale,
        public Source $profileSource,
        public ?\DateTimeImmutable $sharedAt,
        public ?\DateTimeImmutable $verifiedAt,
        public \DateTimeImmutable $createdAt,
        public \DateTimeImmutable $updatedAt,
        public ?\DateTimeImmutable $heldSince = null,
        public ?string $function = null,
    ) {
    }

    public static function enteredByStaff(string $id, string $customerId, ?string $email, ?string $firstName, ?string $lastName, string $locale, \DateTimeImmutable $now, ?string $function = null): self
    {
        return new self($id, $customerId, $email, $firstName, $lastName, $locale, Source::Staff, null, null, $now, $now, function: $function);
    }

    /**
     * A staff edit (R-31-104): a changed name or language becomes staff-entered and unshared; a changed address is unproven.
     * What else follows from it is one step of the store (`People::addressGiven`, R-31-132). Without a difference the same
     * instance returns.
     *
     * @param ?string                                                                             $address the new normalized address, null to keep it
     * @param array{firstName?: ?string, lastName?: ?string, function?: ?string, locale?: string} $fields  absent members stay
     */
    public function changedByStaff(?string $address, array $fields, \DateTimeImmutable $now): self
    {
        $email = $address ?? $this->email;
        $firstName = \array_key_exists('firstName', $fields) ? $fields['firstName'] : $this->firstName;
        $lastName = \array_key_exists('lastName', $fields) ? $fields['lastName'] : $this->lastName;
        $locale = $fields['locale'] ?? $this->locale;
        $person = [$firstName, $lastName, $locale] !== [$this->firstName, $this->lastName, $this->locale];
        $address = $email !== $this->email;

        $function = array_key_exists('function', $fields) ? $fields['function'] : $this->function;

        if (!$person && !$address && $function === $this->function) {
            return $this;
        }

        return $this->with($email, $firstName, $lastName, $locale, $person ? Source::Staff : $this->profileSource, $person || $address ? null : $this->sharedAt, $address ? null : $this->verifiedAt, $now, $function);
    }

    /** Staff take the address away from a person of a company (R-31-113): unproven, and everything shared before is withdrawn. */
    public function withoutAddress(\DateTimeImmutable $now): self
    {
        return null === $this->email ? $this : $this->with(null, $this->firstName, $this->lastName, $this->locale, $this->profileSource, null, null, $now);
    }

    /** Whether the person sees the name: they entered it, or staff shared it (R-31-70). */
    public function visibleToHolder(): bool
    {
        return Source::Customer === $this->profileSource || $this->sharedAt instanceof \DateTimeImmutable;
    }

    /**
     * Whether an entry that was created at this moment is one of the present holder of the address (R-31-132). Never ask with the
     * moment of a change: a new label or the removal of a colleague leaves the former holder's number where it is. The times
     * have whole seconds: the very moment does not count, because it can have been before the change of the address.
     */
    public function holds(\DateTimeImmutable $createdAt): bool
    {
        return !$this->heldSince instanceof \DateTimeImmutable || $createdAt > $this->heldSince;
    }

    /** Staff share the name, by the share action or with an invitation (R-31-73). Without something hidden the same instance returns. */
    public function shared(\DateTimeImmutable $now): self
    {
        if ($this->visibleToHolder() || (null === $this->firstName && null === $this->lastName)) {
            return $this;
        }

        return $this->with($this->email, $this->firstName, $this->lastName, $this->locale, $this->profileSource, $now, $this->verifiedAt, $now);
    }

    /**
     * The person's own edit (R-31-70, R-31-104). A name the person changes becomes their own entry. Where staff entered it
     * and did not share it, the person saw nothing: what they send replaces first and last name, so a hidden value never
     * becomes visible by this edit. The language alone changes nothing about the source. Without a difference in what the
     * person sees the same instance returns.
     *
     * @param array{firstName?: ?string, lastName?: ?string, locale?: string} $fields absent members stay
     */
    public function changedByHolder(array $fields, \DateTimeImmutable $now): self
    {
        $seen = $this->visibleToHolder() ? [$this->firstName, $this->lastName] : [null, null];
        $sent = [
            \array_key_exists('firstName', $fields) ? $fields['firstName'] : $seen[0],
            \array_key_exists('lastName', $fields) ? $fields['lastName'] : $seen[1],
        ];
        $locale = $fields['locale'] ?? $this->locale;
        $person = $sent !== $seen;

        if (!$person && $locale === $this->locale) {
            return $this;
        }
        [$firstName, $lastName] = $person ? $sent : [$this->firstName, $this->lastName];

        return $this->with($this->email, $firstName, $lastName, $locale, $person ? Source::Customer : $this->profileSource, $person ? null : $this->sharedAt, $this->verifiedAt, $now);
    }

    /**
     * The confirmed e-mail change of the customer area (R-31-117, R-31-132): the new address is proven by its link, and
     * what staff shared before is withdrawn. A name the person entered stays theirs.
     */
    public function movedByHolder(string $address, \DateTimeImmutable $now): self
    {
        return $this->with($address, $this->firstName, $this->lastName, $this->locale, $this->profileSource, null, $now, $now);
    }

    /**
     * The person proved the mailbox. The names they give then fill a person without any name, where nothing is lost and
     * nothing staff typed becomes visible (R-31-70).
     */
    public function proven(?string $firstName, ?string $lastName, \DateTimeImmutable $now): self
    {
        return [null, null] === [$this->firstName, $this->lastName] && [null, null] !== [$firstName, $lastName]
            ? $this->with($this->email, $firstName, $lastName, $this->locale, Source::Customer, null, $now, $now)
            : $this->with($this->email, $this->firstName, $this->lastName, $this->locale, $this->profileSource, $this->sharedAt, $now, $now);
    }

    private function with(?string $email, ?string $firstName, ?string $lastName, string $locale, Source $source, ?\DateTimeImmutable $sharedAt, ?\DateTimeImmutable $verifiedAt, \DateTimeImmutable $now, string|false|null $function = false): self
    {
        return new self($this->id, $this->customerId, $email, $firstName, $lastName, $locale, $source, $sharedAt, $verifiedAt, $this->createdAt, $now, $this->heldSince, false === $function ? $this->function : $function);
    }
}
