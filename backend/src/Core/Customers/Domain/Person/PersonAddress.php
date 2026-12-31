<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/** One row of a customer's address book, with who entered it and whether staff shared it (plan 31, section 10). */
final readonly class PersonAddress
{
    public function __construct(
        public string $id,
        public string $customerId,
        public Source $source,
        public ?\DateTimeImmutable $sharedAt,
        public PostalAddress $postal,
        public \DateTimeImmutable $createdAt,
        public \DateTimeImmutable $updatedAt,
    ) {
    }

    /** R-31-70: the customer sees what they entered and what staff shared. */
    public function visibleToHolder(): bool
    {
        return Source::Customer === $this->source || $this->sharedAt instanceof \DateTimeImmutable;
    }

    /**
     * A change makes the address the editor's own entry and ends an earlier sharing (R-31-104). Without a difference the
     * same instance returns, so an untouched address stays shared.
     */
    public function changed(PostalAddress $postal, Source $by, \DateTimeImmutable $now): self
    {
        return $postal->values() === $this->postal->values()
            ? $this
            : new self($this->id, $this->customerId, $by, null, $postal, $this->createdAt, $now);
    }

    /**
     * The recipient was a person who is removed (R-31-128). Nobody entered anything, so source and sharing stay; only a company
     * name the customer does not see makes it an entry of staff.
     */
    public function withoutRecipient(string $company, bool $companyVisible, \DateTimeImmutable $now): self
    {
        $filled = '' === $this->postal->company;
        $postal = PostalAddress::of(['firstName' => '', 'lastName' => '', 'company' => $filled ? $company : $this->postal->company] + $this->postal->values());
        $hidden = $filled && !$companyVisible;

        return new self($this->id, $this->customerId, $hidden ? Source::Staff : $this->source, $hidden ? null : $this->sharedAt, $postal, $this->createdAt, $now);
    }

    /** The share action of staff (R-31-73); an address the customer already sees stays as it is. */
    public function shared(\DateTimeImmutable $now): self
    {
        return $this->visibleToHolder()
            ? $this
            : new self($this->id, $this->customerId, $this->source, $now, $this->postal, $this->createdAt, $now);
    }
}
