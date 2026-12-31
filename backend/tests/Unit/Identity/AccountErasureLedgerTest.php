<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class AccountErasureLedgerTest extends TestCase
{
    private const string ID = '018f0000-0000-7000-8000-000000000001';

    public function testThePrivateJournalContainsOnlyIdsAndTimesAndDeduplicatesReplay(): void
    {
        $root = realpath(sys_get_temp_dir()) . '/account-erasures-' . bin2hex(random_bytes(6));
        $path = $root . '/account-erasures.jsonl';
        $ledger = new FilesystemAccountErasureLedger($root);
        $at = new \DateTimeImmutable('2031-03-01T10:00:00+00:00');

        try {
            $ledger->record(self::ID, $at);
            $ledger->record(self::ID, $at);
            self::assertSame([self::ID], $ledger->idsFrom($path));
            self::assertSame(0, fileperms($path) & 077);
            $bytes = file_get_contents($path);
            self::assertIsString($bytes);
            $rows = explode("\n", trim($bytes));
            self::assertCount(2, $rows);
            self::assertSame(['id' => self::ID, 'at' => $at->format(DATE_ATOM)], json_decode($rows[0], true, flags: JSON_THROW_ON_ERROR));
            file_put_contents($path, '{"id":', FILE_APPEND);
            $this->expectException(\RuntimeException::class);
            $ledger->idsFrom($path);
        } finally {
            @unlink($path);
            @unlink($root . '/.snapshot.lock');
            @rmdir($root);
        }
    }

    /** A staff account and the customer of the same old account: a second import has to know which of them was erased (#2511). */
    public function testTheJournalSaysWhoWasErasedAsStaffOnly(): void
    {
        $root = realpath(sys_get_temp_dir()) . '/account-erasures-' . bin2hex(random_bytes(6));
        $path = $root . '/account-erasures.jsonl';
        $ledger = new FilesystemAccountErasureLedger($root);
        $at = new \DateTimeImmutable('2031-03-01T10:00:00+00:00');
        [$staff, $customer, $both] = ['01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000002', '01900000-0000-7000-8000-000000000003'];

        try {
            $ledger->record($staff, $at, staff: true);
            $ledger->record($staff, $at, staff: true);
            $ledger->record($customer, $at);
            $ledger->record($both, $at);
            $ledger->record($both, $at, staff: true);
            self::assertSame([$staff, $customer, $both], $ledger->idsFrom($path));
            self::assertSame([$staff], $ledger->staffIdsFrom($path), 'Who was erased as a customer once stays one.');
            // What v3.9 wrote: no line says what somebody was, so whoever stands there goes in every role.
            file_put_contents($path, '{"id":"' . $both . '","at":"2026-12-20T10:00:00+00:00"}' . "\n");
            self::assertSame([[$both], []], [$ledger->idsFrom($path), $ledger->staffIdsFrom($path)]);

            // One letter is missing: read as "not staff only", it would take a living customer along.
            foreach (['"as":"staf"', '"as":"customer"', '"as":"Staff"', '"as":""', '"as":null', '"as":7', '"name":"x"'] as $foreign) {
                file_put_contents($path, '{"id":"' . $staff . '","at":"2031-03-01T10:00:00+00:00",' . $foreign . "}\n");

                try {
                    $ledger->idsFrom($path);
                    self::fail($foreign);
                } catch (\RuntimeException $refused) {
                    self::assertSame('Invalid newsletter erasure ledger entry.', $refused->getMessage());
                }
            }
        } finally {
            @unlink($path);
            @unlink($root . '/.snapshot.lock');
            @rmdir($root);
        }
    }
}
