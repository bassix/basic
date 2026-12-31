<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

/**
 * A contact detail of a customer, or of one of its persons when `personId` names one (plan 31, R-31-119). It signs nobody
 * in and never says who a customer is. Who entered it and whether staff shared it works as for an address.
 */
final readonly class ContactDetail
{
    public const int LABEL_MAX = 60;

    /** How many a customer may keep (R-31-119). */
    public const int LIMIT = 100;

    public function __construct(
        public string $id,
        public string $customerId,
        public ?string $personId,
        public ContactKind $kind,
        public string $value,
        public ?string $label,
        public Source $source,
        public ?\DateTimeImmutable $sharedAt,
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
     * A change by staff hides the detail again, one by the customer makes it theirs (R-31-131). Without a difference the
     * same instance returns.
     */
    public function changed(ContactKind $kind, string $value, ?string $label, Source $by, \DateTimeImmutable $now): self
    {
        return [$kind, $value, $label] === [$this->kind, $this->value, $this->label]
            ? $this
            : new self($this->id, $this->customerId, $this->personId, $kind, $value, $label, $by, null, $this->createdAt, $now);
    }

    /** The share action of staff. Without something hidden the same instance returns. */
    public function shared(\DateTimeImmutable $now): self
    {
        return $this->visibleToHolder()
            ? $this
            : new self($this->id, $this->customerId, $this->personId, $this->kind, $this->value, $this->label, $this->source, $now, $this->createdAt, $now);
    }
}
