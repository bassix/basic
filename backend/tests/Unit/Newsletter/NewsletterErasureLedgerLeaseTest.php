<?php

declare(strict_types=1);

namespace App\Tests\Unit\Newsletter;

use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** #1322: an erasure that meets a running backup (it holds the snapshot lease) is refused with a retry hint, not a bare 500, and writes nothing. */
#[Group('critical')]
final class NewsletterErasureLedgerLeaseTest extends TestCase
{
    public function testSeedCreatesPrivateEmptyJournalsAndPreservesWithdrawals(): void
    {
        $dir = realpath(sys_get_temp_dir()) . '/ledger-seed-' . bin2hex(random_bytes(4));
        mkdir($dir, 0700);
        $ledger = new FilesystemNewsletterErasureLedger($dir);

        try {
            $ledger->seed();

            foreach ([$ledger->livePath(), $ledger->withdrawalPath()] as $path) {
                self::assertSame('', file_get_contents($path));
                self::assertSame(0600, fileperms($path) & 0777);
            }
            file_put_contents($ledger->withdrawalPath(), 'kept');
            $ledger->seed();
            self::assertSame('kept', file_get_contents($ledger->withdrawalPath()));
        } finally {
            @unlink($dir . '/newsletter-withdrawals.jsonl');
            @unlink($dir . '/newsletter-erasures.jsonl');
            @unlink($dir . '/.withdrawals.lock');
            @unlink($dir . '/.snapshot.lock');
            @rmdir($dir);
        }
    }

    public function testAnErasureDuringABackupAsksTheOperatorToRetryAndWritesNothing(): void
    {
        $dir = realpath(sys_get_temp_dir()) . '/ledger-lease-' . bin2hex(random_bytes(4));
        mkdir($dir, 0700);
        $backup = fopen($dir . '/.snapshot.lock', 'c');
        self::assertIsResource($backup);
        self::assertTrue(flock($backup, \LOCK_EX));

        try {
            new FilesystemNewsletterErasureLedger($dir, 0)->record('018f0000-0000-7000-8000-000000000001', new \DateTimeImmutable());
            self::fail('The erasure must be refused while the backup holds the lease.');
        } catch (Rejected $e) {
            self::assertSame([Rejection::StoreUnavailable, 60], [$e->reason, $e->retryAfter]);
            self::assertFileDoesNotExist($dir . '/newsletter-erasures.jsonl');
            $ledger = new FilesystemNewsletterErasureLedger($dir, 0);
            $record = new ConsentRecord('018f0000-0000-7000-8000-000000000002', '018f0000-0000-7000-8000-000000000001', 'newsletter', 'withdrawn', 'v1', 'en', 'form', new \DateTimeImmutable());
            $ledger->withdraw($record);
            self::assertSame(1, iterator_count($ledger->withdrawalsFrom($ledger->livePath())));
        } finally {
            @unlink($dir . '/newsletter-withdrawals.jsonl');
            @unlink($dir . '/newsletter-erasures.jsonl');
            @unlink($dir . '/.withdrawals.lock');
            flock($backup, \LOCK_UN);
            fclose($backup);
            @unlink($dir . '/.snapshot.lock');
            @rmdir($dir);
        }
    }
}
