<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\Records\IdKind;
use App\Core\Shared\Application\Records\RecordIds;
use App\Core\Shared\Application\Records\RecordsRefused;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The register of the import (plan 31, R-31-118): one id is one record, and what may differ from that is named here. */
#[Group('critical')]
final class RecordIdsTest extends TestCase
{
    private const string ID = '0192a000-0000-7000-8000-00000000000a';
    private const string OTHER = '0192a000-0000-7000-8000-00000000000b';

    /**
     * Who may have the same id, in both orders. An account is "of it" when its person has this very id, "of another" when not, and
     * without a word when the row does not say it. The same record named again is fine; everything that is not here is refused.
     */
    private const array SHARED = [
        ['Person', 'CustomerAccount of it'],
        ['Person', 'CustomerAccount'],
        ['Person', 'OldAccount of it'],
        ['Person', 'OldAccount'],
        ['CustomerAccount of it', 'OldAccount of it'],
        ['CustomerAccount of another', 'OldAccount of another'],
        ['CustomerAccount', 'CustomerAccount of it'],
        ['CustomerAccount', 'CustomerAccount of another'],
        ['CustomerAccount', 'OldAccount of it'],
        ['CustomerAccount', 'OldAccount of another'],
        ['CustomerAccount', 'OldAccount'],
        ['OldAccount', 'CustomerAccount of it'],
        ['OldAccount', 'CustomerAccount of another'],
        ['OldAccount', 'OldAccount of it'],
        ['OldAccount', 'OldAccount of another'],
        // Never "of it": the customer half has an id of its own, or a deletion of the one would take the other along.
        ['Staff', 'OldAccount of another'],
        ['Staff', 'OldAccount'],
    ];

    /** @return iterable<string, array{string, string}> every kind with every kind */
    public static function pairs(): iterable
    {
        foreach (array_keys(self::records()) as $first) {
            foreach (array_keys(self::records()) as $second) {
                yield $first . ', ' . $second => [$first, $second];
            }
        }
    }

    #[DataProvider('pairs')]
    public function testOnlyTheNamedPairsShareAnId(string $first, string $second): void
    {
        $ids = new RecordIds();
        $ids->enter(self::records()[$first][0], self::ID, self::records()[$first][1]);

        if ($first !== $second && !\in_array([$first, $second], self::SHARED, true) && !\in_array([$second, $first], self::SHARED, true)) {
            $this->expectException(RecordsRefused::class);
            $this->expectExceptionMessageIsOrContains('One id names two records: ' . self::ID . ' is ');
        }
        $ids->enter(self::records()[$second][0], self::ID, self::records()[$second][1]);
        self::assertTrue($ids->has(self::records()[$first][0], self::ID) && $ids->has(self::records()[$second][0], self::ID));
    }

    /** What an earlier row did not say, a later one can; then it counts for every row before and after. */
    public function testAnOwnerThatComesLaterIsComparedToo(): void
    {
        $ids = new RecordIds();
        $ids->enter(IdKind::CustomerAccount, self::ID);
        $ids->enter(IdKind::Person, self::ID, 'c');
        self::assertNull($ids->ownerOf(IdKind::CustomerAccount, self::ID));
        $this->expectExceptionMessageIsOrContains('One id names two records: ' . self::ID . ' is a person of c and an account of the customer area of ' . self::OTHER . '.');
        $ids->enter(IdKind::CustomerAccount, self::ID, self::OTHER);
    }

    /** The owner is an id as well: a person's account cannot belong to a company, nor a person to a person. */
    public function testAnOwnerHasAKindToo(): void
    {
        $ids = new RecordIds();
        $ids->enter(IdKind::OldAccount, self::ID, self::OTHER);
        $this->expectExceptionMessageIsOrContains(self::OTHER . ' is a person and a customer.');
        $ids->enter(IdKind::Customer, self::OTHER);
    }

    /** MariaDB finds one under the other, so they are one id. */
    public function testCaseAndSpacesAtTheEndMakeNoOtherId(): void
    {
        $ids = new RecordIds();
        $ids->enter(IdKind::Customer, self::ID);
        self::assertTrue($ids->has(IdKind::Customer, strtoupper(self::ID) . ' '));
        $this->expectException(RecordsRefused::class);
        $ids->enter(IdKind::Staff, strtoupper(self::ID));
    }

    /** @return array<string, array{IdKind, ?string}> made from the list of kinds, so a new one is refused with all others here */
    private static function records(): array
    {
        $records = [];

        foreach (IdKind::cases() as $kind) {
            $records += match ($kind->owner()) {
                null             => [$kind->name => [$kind, null]],
                IdKind::Customer => [$kind->name => [$kind, 'c']],
                default          => [$kind->name => [$kind, null], $kind->name . ' of it' => [$kind, self::ID], $kind->name . ' of another' => [$kind, self::OTHER]],
            };
        }

        return $records;
    }
}
