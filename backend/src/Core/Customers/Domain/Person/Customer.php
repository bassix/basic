<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/**
 * The one who buys: a private customer or a company (plan 31, 4.1 and R-31-110). The address book, the contact details,
 * the trash and the revision are the customer's; who signs in is a `Person` of the customer.
 *
 * `revision` counts every accepted change of the customer, its persons, contact details, addresses and accounts, and
 * guards each of them (compare and set, R-31-123). `source` and `sharedAt` speak of kind, company name and VAT id.
 *
 * @phpstan-type Company array{kind: CustomerKind, companyName: ?string, vatId: ?string}
 */
final readonly class Customer
{
    public const int COMPANY_MAX = 100;

    private const array PRIVATE = ['kind' => CustomerKind::Person, 'companyName' => null, 'vatId' => null];

    /** @throws \DomainException for a company without a name, and for a private customer with a company name or a VAT id */
    public function __construct(
        public string $id,
        public CustomerKind $kind,
        public ?string $companyName,
        public ?string $vatId,
        public Source $source,
        public ?\DateTimeImmutable $sharedAt,
        public ?string $mainPersonId,
        public PersonStatus $status,
        public ?\DateTimeImmutable $trashedAt,
        public int $revision,
        public \DateTimeImmutable $createdAt,
        public \DateTimeImmutable $updatedAt,
    ) {
        if (CustomerKind::Company === $kind ? null === $companyName || '' === trim($companyName) : null !== $companyName || null !== $vatId) {
            throw new \DomainException('A company has a name, and a private customer has neither a company name nor a VAT id.');
        }
    }

    /** @param Company $company */
    public static function created(string $id, array $company, Source $source, ?string $mainPersonId, \DateTimeImmutable $now): self
    {
        return new self($id, $company['kind'], $company['companyName'], $company['vatId'], $source, null, $mainPersonId, PersonStatus::Active, null, 1, $now, $now);
    }

    public function isCompany(): bool
    {
        return CustomerKind::Company === $this->kind;
    }

    /** Whether the persons of the customer see kind, company name and VAT id: one of them entered it, or staff shared it. */
    public function visibleToHolder(): bool
    {
        return Source::Customer === $this->source || $this->sharedAt instanceof \DateTimeImmutable;
    }

    /**
     * What a person of the customer sees of it. While staff keep a company hidden they see a private customer.
     *
     * @return Company
     */
    public function seenByHolder(): array
    {
        return $this->visibleToHolder() ? $this->company() : self::PRIVATE;
    }

    /** @return Company */
    public function company(): array
    {
        return ['kind' => $this->kind, 'companyName' => $this->companyName, 'vatId' => $this->vatId];
    }

    /**
     * A staff edit: what differs becomes staff-entered and unshared (R-31-131). Without a difference the same instance returns.
     *
     * @param Company $company
     */
    public function changedByStaff(array $company, \DateTimeImmutable $now): self
    {
        return $company === $this->company() ? $this : $this->entered($company, Source::Staff, $now);
    }

    /**
     * An own edit, against what the person sees: where staff entered a company and did not share it, what they send
     * replaces all of it, so a hidden value never becomes visible by this edit. Without a difference in what they see the
     * same instance returns.
     *
     * @param Company $company
     */
    public function changedByHolder(array $company, \DateTimeImmutable $now): self
    {
        return $company === $this->seenByHolder() ? $this : $this->entered($company, Source::Customer, $now);
    }

    /** The share action of staff on kind, company name and VAT id (R-31-131). Without something hidden the same instance returns. */
    public function shared(\DateTimeImmutable $now): self
    {
        return $this->visibleToHolder() || !$this->isCompany() ? $this : $this->with($this->company(), $this->source, $now, $this->status, $this->trashedAt, $now);
    }

    /** A write to something of the customer: a person, an address, a contact detail or an account (R-31-123). */
    public function withMain(Person $person, \DateTimeImmutable $now): self
    {
        if (!$this->isCompany() || $person->customerId !== $this->id) {
            throw new \DomainException('Only a company can choose its own contact.');
        }

        return new self($this->id, $this->kind, $this->companyName, $this->vatId, $this->source, $this->sharedAt, $person->id, $this->status, $this->trashedAt, $this->revision + 1, $this->createdAt, $now);
    }

    public function touched(\DateTimeImmutable $now): self
    {
        return $this->moved($this->status, $this->trashedAt, $now);
    }

    public function trashed(\DateTimeImmutable $now): self
    {
        return $this->moved(PersonStatus::Trash, $now, $now);
    }

    public function restored(\DateTimeImmutable $now): self
    {
        return $this->moved(PersonStatus::Active, null, $now);
    }

    /** @param Company $company */
    private function entered(array $company, Source $by, \DateTimeImmutable $now): self
    {
        return $this->with($company, $by, null, $this->status, $this->trashedAt, $now);
    }

    private function moved(PersonStatus $status, ?\DateTimeImmutable $trashedAt, \DateTimeImmutable $now): self
    {
        return $this->with($this->company(), $this->source, $this->sharedAt, $status, $trashedAt, $now);
    }

    /**
     * Every change is one revision. The main person is not part of one: it follows the persons (R-31-112, `People`).
     *
     * @param Company $company
     */
    private function with(array $company, Source $source, ?\DateTimeImmutable $sharedAt, PersonStatus $status, ?\DateTimeImmutable $trashedAt, \DateTimeImmutable $now): self
    {
        return new self($this->id, $company['kind'], $company['companyName'], $company['vatId'], $source, $sharedAt, $this->mainPersonId, $status, $trashedAt, $this->revision + 1, $this->createdAt, $now);
    }
}
