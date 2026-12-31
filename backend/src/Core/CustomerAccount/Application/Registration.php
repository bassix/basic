<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\IssuedLink;

/**
 * A self-registration until its mailbox is proven (plan 31, 4.1 and 8.1): no customer and no account exists for it
 * (R-31-06). `generation` counts every change. A confirmation link belongs to one generation (R-31-36), and only a
 * pending registration has one; the raw token is never here.
 */
final readonly class Registration
{
    /** Days a pending registration waits before the daily task ends it. */
    public const int PENDING_DAYS = 14;

    public function __construct(
        public string $id,
        public string $email,
        public ?string $firstName,
        public ?string $lastName,
        public string $locale,
        public RegistrationStatus $status,
        public int $generation,
        #[\SensitiveParameter]
        public ?string $tokenHash,
        public ?\DateTimeImmutable $expiresAt,
        public \DateTimeImmutable $pendingSince,
        public \DateTimeImmutable $createdAt,
    ) {
    }

    /** @param array{address: string, firstName: ?string, lastName: ?string, locale: string} $values */
    public static function started(string $id, array $values, IssuedLink $link, \DateTimeImmutable $now): self
    {
        return new self($id, $values['address'], $values['firstName'], $values['lastName'], $values['locale'], RegistrationStatus::Pending, 1, $link->hash, $link->expiresAt, $now, $now);
    }

    /**
     * The holder asks again: the next generation with a new link, and the name and language of the request the link
     * belongs to. One that was ended by the clock, or would be tonight, starts its days again (R-31-53).
     *
     * @param array{address: string, firstName: ?string, lastName: ?string, locale: string} $values
     */
    public function askedAgain(array $values, IssuedLink $link, \DateTimeImmutable $now): self
    {
        return new self(
            $this->id,
            $this->email,
            $values['firstName'],
            $values['lastName'],
            $values['locale'],
            RegistrationStatus::Pending,
            $this->generation + 1,
            $link->hash,
            $link->expiresAt,
            $this->isWaiting($now) ? $this->pendingSince : $now,
            $this->createdAt,
        );
    }

    /** Ended by the clock; the link is dead (section 8.1). */
    public function expired(): self
    {
        return $this->withoutLink(RegistrationStatus::Expired, $this->pendingSince);
    }

    /** Ended by staff; the link is dead and the holder cannot take it up again (R-31-53, R-31-96). */
    public function trashed(): self
    {
        return $this->withoutLink(RegistrationStatus::Trash, $this->pendingSince);
    }

    /** Taken out of the trash: pending with new days and without a link; the holder registers again for one (R-31-97). */
    public function restored(\DateTimeImmutable $now): self
    {
        return $this->withoutLink(RegistrationStatus::Pending, $now);
    }

    /** @return array{firstName: ?string, lastName: ?string, locale: string} what the newest request said about the person */
    public function details(): array
    {
        return ['firstName' => $this->firstName, 'lastName' => $this->lastName, 'locale' => $this->locale];
    }

    /** Pending and inside its days. One the daily task has not reached yet counts as ended. */
    public function isWaiting(\DateTimeImmutable $now): bool
    {
        return RegistrationStatus::Pending === $this->status && $this->pendingSince > self::endedBefore($now);
    }

    /** Whether the link of this generation can still be redeemed, as far as the registration itself decides it. */
    public function hasLiveLink(\DateTimeImmutable $now): bool
    {
        return RegistrationStatus::Pending === $this->status && null !== $this->tokenHash && $this->expiresAt instanceof \DateTimeImmutable && $now < $this->expiresAt;
    }

    /** A pending registration that began at this instant or earlier has had its days. */
    public static function endedBefore(\DateTimeImmutable $now): \DateTimeImmutable
    {
        return $now->modify('-' . self::PENDING_DAYS . ' days');
    }

    private function withoutLink(RegistrationStatus $status, \DateTimeImmutable $pendingSince): self
    {
        return new self($this->id, $this->email, $this->firstName, $this->lastName, $this->locale, $status, $this->generation + 1, null, null, $pendingSince, $this->createdAt);
    }
}
