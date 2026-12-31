<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/**
 * The register of the import: whose is this id (plan 31, R-31-118, R-31-129)? The erasure log, comments and mails hold an id
 * without its kind, so one id for two records would hand the data of one to the other, or erase it with them. Every row that
 * brings or names the id of somebody enters it here, and the second of two that do not fit refuses the file, in whatever order
 * they come. Whoever translates an id asks here.
 */
final class RecordIds
{
    /**
     * Kinds that share an id when both mean the same person. A pair that stands in neither list is refused, and so is every
     * pair with a kind that comes later.
     */
    private const array SAME_PERSON = [
        // The customer half of an old account became a person and kept the id, because log, comments and mails name it.
        [IdKind::OldAccount, IdKind::Person],
        // The move opens an account for whom staff had invited, under the id of that new person.
        [IdKind::CustomerAccount, IdKind::Person],
        // The same for a person who was there already with this address: the account gets the id of the old one.
        [IdKind::CustomerAccount, IdKind::OldAccount],
    ];

    /** Kinds that share an id and mean two records. */
    private const array TWO_HALVES = [
        // Staff and customer in one old account: staff keep the id and the mails, the customer half is a person with another id.
        [IdKind::Staff, IdKind::OldAccount],
    ];

    /** @var array<string, array<string, ?string>> owner by kind and id; null while no row has named one */
    private array $owners = [];

    /**
     * @param ?string $owner the customer of a person, the person of an account; null when this row does not say it
     *
     * @throws RecordsRefused
     */
    public function enter(IdKind $kind, string $id, ?string $owner = null): void
    {
        $key = $this->key($id);

        foreach (IdKind::cases() as $other) {
            if ($this->has($other, $id) && !$this->fit($key, $kind, $owner, $other, $this->owners[$other->name][$key])) {
                throw new RecordsRefused(\sprintf('One id names two records: %s is %s and %s. The erasure log, comments and mails name only the id, so nobody could tell them apart. Nothing was changed. Correct these records on the old site and export again.', $id, $this->named($other, $this->owners[$other->name][$key]), $this->named($kind, $owner)));
            }
        }
        $this->owners[$kind->name][$key] ??= $owner;

        if (null !== $owner && ($whose = $kind->owner()) instanceof IdKind) {
            $this->enter($whose, $owner);
        }
    }

    public function has(IdKind $kind, string $id): bool
    {
        return \array_key_exists($this->key($id), $this->owners[$kind->name] ?? []);
    }

    /** Whom the record of this kind belongs to; null when there is none, or nobody said it. */
    public function ownerOf(IdKind $kind, string $id): ?string
    {
        return $this->owners[$kind->name][$this->key($id)] ?? null;
    }

    private function fit(string $key, IdKind $kind, ?string $owner, IdKind $other, ?string $known): bool
    {
        $pair = static fn (array $pair): bool => [$kind, $other] === $pair || [$other, $kind] === $pair;

        if (array_any(self::TWO_HALVES, $pair)) {
            return true;
        }

        if ($kind !== $other && !array_any(self::SAME_PERSON, $pair)) {
            return false;
        }
        // Two kinds are compared by the person they mean, and a person means itself.
        [$one, $two] = $kind === $other ? [$owner, $known] : [IdKind::Person === $kind ? $key : $owner, IdKind::Person === $other ? $key : $known];

        return null === $one || null === $two || $this->key($one) === $this->key($two);
    }

    private function named(IdKind $kind, ?string $owner): string
    {
        return $kind->value . (null === $owner ? '' : ' of ' . $owner);
    }

    /** MariaDB compares ids without case and without spaces at the end. */
    private function key(string $id): string
    {
        return strtolower(rtrim($id));
    }
}
