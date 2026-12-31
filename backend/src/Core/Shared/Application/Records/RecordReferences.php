<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

use Symfony\Component\Uid\Uuid;

/** Ids that are different in the new installation, and what the operator has to know about the rows that were adapted. */
final class RecordReferences
{
    public const string NUMBER_COUNTER = 'number_counter';
    public const string PAGE = 'page_id';
    public const string MEDIA = 'media_id';

    /** A key that the new installation has; the id is the key itself. */
    public const string MEDIA_KEY = 'media_key';

    /** An address of an old account in the book of a company; the id is the person whose account brought it. */
    public const string PRIVATE_ADDRESS = 'private_address';

    /** Business key of a mail to an account that does not come along; the id is the account. */
    public const string ACCOUNT_MAIL = 'account_mail';
    private const string SECOND_IDS = '6d3f0a52-0c3b-5c58-9d8e-2a5f3f2600aa';
    private const string CUSTOMER_IDS = '0b7f6c1e-5d1a-5e0b-9c37-4f1d2a286000';

    /** @var array<string, array<string, string>> */
    private array $ids = [];

    /** @var array<string, array<array{item: ?string, about: ?string}>> an item is its own key, so that a message names it once */
    private array $notes = [];

    /** @param RecordIds $owners whose id is it: the one place that knows staff, customers, persons and accounts */
    public function __construct(public readonly RecordIds $owners = new RecordIds())
    {
    }

    /** Always the same second id for one old id, for a row that becomes two records. */
    public static function secondId(string $id): string
    {
        return Uuid::v5(Uuid::fromString(self::SECOND_IDS), $id)->toRfc4122();
    }

    /** The id of the customer who came into being for a person: never the person's own, and the same in every import. */
    public static function customerIdOf(string $personId): string
    {
        return Uuid::v5(Uuid::fromString(self::CUSTOMER_IDS), $personId)->toRfc4122();
    }

    /**
     * The first answer without a language stays the general one.
     *
     * @param self::* $kind
     */
    public function set(string $kind, string $old, string $new, ?string $locale = null): void
    {
        if (null !== $locale) {
            $this->ids[$kind][$old . '|' . $locale] = $new;
        }
        $this->ids[$kind][$old] ??= $new;
    }

    /**
     * The person whom an old account became, a new one or one with the same address who was there already; null for an account
     * that was no customer or does not come along. Whatever the file brings under the id of an old account asks here, and
     * `ErasedPersons` goes the way back from the erasure log. Mails of somebody who is staff too stay with that account.
     */
    public function personOf(string $account): ?string
    {
        return $this->owners->ownerOf(IdKind::OldAccount, $account);
    }

    /** @param self::* $kind */
    public function get(string $kind, string $old, ?string $locale = null): ?string
    {
        return $this->ids[$kind][$old . '|' . $locale] ?? $this->ids[$kind][$old] ?? null;
    }

    /**
     * @param self::* $kind
     *
     * @return array<string, string> new ids by old id
     */
    public function all(string $kind): array
    {
        return $this->ids[$kind] ?? [];
    }

    /**
     * @param string|null $item  an address, a key or an id that the output of the import lists. The only personal data in it are the names
     *                           that would otherwise be lost (Customers); notes never reach a log
     * @param string|null $about the id of the person, so that nothing is said about somebody who is erased again
     */
    public function note(string $message, ?string $item = null, ?string $about = null): void
    {
        if (null === $item) {
            $this->notes[$message][] = ['item' => null, 'about' => $about];
        } else {
            $this->notes[$message]['=' . $item] = ['item' => $item, 'about' => $about];
        }
    }

    public function noted(string $message, string $item): bool
    {
        return isset($this->notes[$message]['=' . $item]);
    }

    /** A later row knows better what became of the item. */
    public function forget(string $message, string $item): void
    {
        unset($this->notes[$message]['=' . $item]);
        $this->notes = array_filter($this->notes);
    }

    /** @param list<string> $persons who is erased again */
    public function withdraw(array $persons): void
    {
        $gone = array_flip($persons);
        $this->notes = array_filter(array_map(static fn (array $notes): array => array_filter($notes, static fn (array $note): bool => null === $note['about'] || !isset($gone[$note['about']])), $this->notes));
    }

    /** @return array<string, array{count: int, items: list<string>}> */
    public function notes(): array
    {
        return array_map(static fn (array $notes): array => ['count' => \count($notes), 'items' => array_values(array_filter(array_column($notes, 'item'), \is_string(...)))], $this->notes);
    }
}
