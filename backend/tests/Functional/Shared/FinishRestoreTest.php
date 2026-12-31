<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Core\Shared\Application\Recovery\RecoverRestore;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;
use App\Tests\Support\CarryOver;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class FinishRestoreTest extends ApiTestCase
{
    use CarryOver;
    use StaffAccounts;

    private const string MARK = '.restore-deletions-run.Ab12Cd.';
    private const string CONTACT = 'deletions.jsonl';
    private const string NEWS = 'newsletter-erasures.jsonl';
    private const string ACCOUNT = 'account-erasures.jsonl';
    private const string PART = '-0123456789abcdef';
    private const array ALL = [self::CONTACT, self::NEWS, self::ACCOUNT];

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    /** @var array<string, ContactRequest> */
    private array $restored = [];

    /** @return iterable<string,array{int, bool}> */
    public static function stops(): iterable
    {
        yield 'database imported before mail' => [0, false];

        yield 'archive installed and contact copy interrupted' => [0, true];

        yield 'contact installed' => [1, false];

        yield 'newsletter copy interrupted' => [1, true];

        yield 'newsletter installed' => [2, false];

        yield 'account copy interrupted' => [2, true];

        yield 'all installed before cleanup' => [3, false];
    }

    #[DataProvider('stops')]
    public function testRestoreThenReopeningKeepsBothHistories(int $installed, bool $copying): void
    {
        $at = new \DateTimeImmutable('2031-02-01');
        $source = $this->root . '/source';
        $mail = $this->root . '/mail';
        $contacts = new FilesystemContactDeletionLedger($source);
        $news = new FilesystemNewsletterErasureLedger($source);
        $accounts = new FilesystemAccountErasureLedger($source);
        $id = $this->contact();
        $op = $contacts->beginDeletion($id, $at);
        $pending = PrivateFiles::read($contacts->livePath());
        $contacts->markCommitted($op);
        $subscriber = Uuid::v7()->toRfc4122();
        self::getContainer()->get(Subscribers::class)->save(new Subscriber($subscriber, 'subscriber@example.test', 'en', '1', $at));
        $news->record($subscriber, $at);
        $user = self::staff('erased@example.test');
        $accounts->record($user, $at, staff: true);

        foreach ([self::CONTACT, self::NEWS, self::ACCOUNT] as $i => $name) {
            $bytes = PrivateFiles::read($source . '/' . $name);
            $this->put(self::MARK . 'live.' . $name, $bytes);

            if ($i < $installed) {
                $this->put($name, $bytes);
            } elseif ($i === $installed && $copying) {
                $this->put('.' . $name . self::PART, substr($bytes, 0, -8));

                if (0 === $i) {
                    $this->put($name, $pending);
                }
            }
        }

        // Import stops before still_the_same. The source has already moved beyond both staged copies.
        $missing = Uuid::v7()->toRfc4122();

        if (0 === $installed) {
            self::getContainer()->get(Subscribers::class)->save(new Subscriber($missing, 'missing@example.test', 'en', '1', $at));
            $news->record($missing, $at);
            $accounts->record($missing, $at);
        }

        // Entries made after reopening, including a deletion which rolled back before its outcome was written.
        $keep = $this->contact();
        $live = new FilesystemContactDeletionLedger($mail);
        $unresolved = $live->beginDeletion($keep, $at);
        $later = Uuid::v7()->toRfc4122();
        new FilesystemNewsletterErasureLedger($mail)->record($later, $at);
        new FilesystemAccountErasureLedger($mail)->record($later, $at);
        $before = $this->lists();

        $output = $this->command(1);
        self::assertStringContainsString('Source resolution required', $output);
        $markers = glob($mail . '/.restore-deletions-*');
        self::assertIsArray($markers);
        self::assertCount(3, $markers);
        self::assertSame([], glob($mail . '/.replayed-*'));

        if (0 === $installed) {
            self::assertSame($missing, self::db()->fetchOne('SELECT id FROM newsletter_subscriber WHERE id = ?', [$missing]));
            self::assertContains($missing, $news->idsFrom($source . '/' . self::NEWS));
            self::assertContains($missing, $accounts->idsFrom($source . '/' . self::ACCOUNT));
        }

        foreach (array_keys($before) as $name) {
            self::assertStringContainsString('Warning: ' . $name . ' was not compared with the current source', $output);
        }
        self::assertStringNotContainsString('complete', $output);
        self::assertFalse(self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
        self::assertSame($keep, self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$keep]));
        self::assertFalse(self::db()->fetchOne('SELECT id FROM newsletter_subscriber WHERE id = ?', [$subscriber]));
        self::assertFalse(self::db()->fetchOne('SELECT id FROM app_user WHERE id = ?', [$user]));
        self::assertSame([$id], $live->entriesFrom($live->livePath()));
        self::assertStringContainsString('"' . $unresolved . '","state":"aborted"', PrivateFiles::read($live->livePath()));
        self::assertEqualsCanonicalizing([$subscriber, $later], $news->idsFrom($mail . '/' . self::NEWS));
        self::assertEqualsCanonicalizing([$user, $later], $accounts->idsFrom($mail . '/' . self::ACCOUNT));
        self::assertSame([$user], $accounts->staffIdsFrom($mail . '/' . self::ACCOUNT));
        $after = $this->lists();

        foreach ($before as $name => $prefix) {
            self::assertNotSame('', $prefix);
            self::assertSame($prefix, substr($after[$name], 0, strlen($prefix)));
        }

        if (0 === $installed) {
            foreach ([self::NEWS, self::ACCOUNT] as $name) {
                $this->put('.restore-deletions-latest.live.' . $name, PrivateFiles::read($source . '/' . $name));
            }
        }
        $this->command(0, self::ALL);

        if (0 === $installed) {
            self::assertFalse(self::db()->fetchOne('SELECT id FROM newsletter_subscriber WHERE id = ?', [$missing]));
            self::assertContains($missing, $news->idsFrom($mail . '/' . self::NEWS));
            self::assertContains($missing, $accounts->idsFrom($mail . '/' . self::ACCOUNT));
            $after = $this->lists();
        }
        self::assertSame([], glob($mail . '/.restore-deletions-*'));
        $saved = glob($mail . '/.replayed-*/saved.restore-deletions-*');
        self::assertIsArray($saved);
        self::assertCount(0 === $installed ? 5 : 3, $saved);
        $receipt = PrivateFiles::read(dirname($saved[0]) . '/source-resolution.json');

        foreach (self::ALL as $name) {
            self::assertStringContainsString($name, $receipt);
        }
        self::assertSame([], glob($mail . '/.*.jsonl-*'));
        self::assertStringContainsString('No staged list', $this->command(0));
        self::assertSame($after, $this->lists());
    }

    public function testOldMarkerPartsAndAnInterruptedRecovery(): void
    {
        $mail = $this->root . '/mail';
        $this->put(self::MARK . 'jsonl', '');
        $id = Uuid::v7()->toRfc4122();
        $entry = '{"id":"' . $id . '","at":"2031-01-01T00:00:00+00:00"}';
        $this->put('.' . self::NEWS . self::PART, $entry);
        $this->put('.' . self::ACCOUNT . self::PART, $entry);
        $this->put('.joining-' . self::NEWS, 'torn');
        $restore = self::getContainer()->get(RecoverRestore::class);

        try {
            $restore->recover(function (string $step): void {
                if ('Draining private mail erasures.' === $step) {
                    self::assertStringContainsString('Another operator', $this->command(1));

                    throw new \LogicException('interrupted');
                }
            });
            self::fail('Did not reach the interruption.');
        } catch (\LogicException $error) {
            self::assertSame('interrupted', $error->getMessage());
        }
        self::assertFileExists($mail . '/' . self::MARK . 'jsonl');
        $this->put(self::NEWS, str_replace($id, Uuid::v7()->toRfc4122(), $entry) . "\n");
        self::assertStringContainsString('Source resolution required for ' . self::ACCOUNT, $this->command(1, [self::CONTACT, self::NEWS]));
        self::assertFileExists($mail . '/' . self::MARK . 'jsonl');
        $warnings = $this->command(0, self::ALL);

        foreach ([self::CONTACT, self::NEWS, self::ACCOUNT] as $name) {
            self::assertStringContainsString('Warning: ' . $name, $warnings);
        }
        self::assertStringNotContainsString('complete', $warnings);
        self::assertSame(2, substr_count(PrivateFiles::read($mail . '/' . self::NEWS), "\n"));
        self::assertSame($entry . "\n", PrivateFiles::read($mail . '/' . self::ACCOUNT));
    }

    public function testTornLineConflictAndUnknownOutcomeKeepTheBarrier(): void
    {
        $source = new FilesystemContactDeletionLedger($this->root . '/source');
        $op = $source->beginDeletion(Uuid::v7()->toRfc4122(), new \DateTimeImmutable());
        $pending = PrivateFiles::read($source->livePath());
        $marker = self::MARK . 'jsonl' . self::PART;
        $this->put($marker, $pending . '{"op":"private-canary');
        $message = $this->command(1);
        self::assertStringContainsString($marker . ' at line 2', $message);
        self::assertStringNotContainsString('private-canary', $message);
        $path = $this->root . '/mail/' . $marker;
        self::assertTrue(unlink($path));
        $this->put($marker, $pending);
        self::assertStringContainsString('Resolving open', $this->command(1));
        $this->put($marker, '{"op":"' . $op . '","state":"committed"}' . "\n");
        $source->markAborted($op);
        $aborted = PrivateFiles::read($source->livePath());
        $this->put(self::CONTACT, $aborted);
        $this->command(1);
        self::assertSame($aborted, PrivateFiles::read($this->root . '/mail/' . self::CONTACT));
        self::assertFileExists($path);
    }

    public function testAChangedStageDuringReplayAndACutBeforeAnotherEntry(): void
    {
        $name = self::MARK . 'archive.' . self::ACCOUNT;
        $entry = '{"id":"' . Uuid::v7()->toRfc4122() . '","at":"2031-02-01T00:00:00+00:00"}' . "\n";
        $this->put($name, '');
        $restore = self::getContainer()->get(RecoverRestore::class);

        try {
            $restore->recover(function (string $step) use ($name, $entry): void {
                if ('Replaying ' . self::ACCOUNT === $step) {
                    $this->put($name, $entry);
                }
            }, self::ALL);
            self::fail('A new erasure in a staged file was not replayed.');
        } catch (\RuntimeException) {
            self::assertFileExists($this->root . '/mail/' . $name);
        }
        $this->put(self::ACCOUNT, $entry . '{"id":' . $entry);
        self::assertStringContainsString('Damaged record in account-erasures.jsonl at line 2', $this->command(1));
        self::assertSame($entry, PrivateFiles::read($this->root . '/mail/' . $name));
    }

    public function testSnapshotLeaseAndUnsafeFilesRefuseRecovery(): void
    {
        $mail = $this->root . '/mail';
        $name = self::MARK . 'jsonl';
        $this->put($name, '');
        $held = false;
        self::getContainer()->get(RecoverRestore::class)->recover(function (string $step) use ($mail, &$held): void {
            if (str_starts_with($step, 'Reading ')) {
                $lease = PrivateFiles::lock($mail . '/.snapshot.lock');
                $held = !flock($lease, LOCK_EX|LOCK_NB);
                fclose($lease);
            }
        }, self::ALL);
        self::assertTrue($held);
        $this->put($name, '');
        $part = $mail . '/.' . self::NEWS . self::PART;
        self::assertTrue(symlink($mail . '/' . $name, $part));
        $this->command(1);
        self::assertTrue(unlink($part));
        self::assertTrue(link($mail . '/' . $name, $part));
        $this->command(1);
        self::assertFileExists($mail . '/' . $name);
    }

    public function testTheDatabaseConfirmsACommitAndOnlyTheSiteKnowsOfTwoErasures(): void
    {
        $at = new \DateTimeImmutable('2031-02-01');
        $mail = $this->root . '/mail';
        $id = $this->contact();
        $source = new FilesystemContactDeletionLedger($this->root . '/source');
        $op = $source->beginDeletion($id, $at);
        $this->put(self::MARK . 'archive.' . self::CONTACT, PrivateFiles::read($source->livePath()));
        $requests = self::getContainer()->get(ContactRequests::class);
        $requests->remove($requests->get($id) ?? throw new \LogicException());

        $subscriber = Uuid::v7()->toRfc4122();
        self::getContainer()->get(Subscribers::class)->save(new Subscriber($subscriber, 'later@example.test', 'en', '1', $at));
        new FilesystemNewsletterErasureLedger($mail)->record($subscriber, $at);
        $user = self::staff('later-staff@example.test');
        new FilesystemAccountErasureLedger($mail)->record($user, $at, staff: true);

        $output = $this->command(0, self::ALL);
        self::assertStringContainsString('"' . $op . '","state":"committed"', $this->lists()[self::CONTACT]);
        self::assertStringContainsString('Warning: ' . self::NEWS, $output);
        self::assertStringContainsString('Warning: ' . self::ACCOUNT, $output);
        self::assertFalse(self::db()->fetchOne('SELECT id FROM newsletter_subscriber WHERE id = ?', [$subscriber]));
        self::assertFalse(self::db()->fetchOne('SELECT id FROM app_user WHERE id = ?', [$user]));
    }

    public function testPendingSourceCommitCannotBeAbortedByTheRestoredContact(): void
    {
        $id = $this->contact();
        $source = new FilesystemContactDeletionLedger($this->root . '/source');
        $op = $source->beginDeletion($id, new \DateTimeImmutable());
        // The source committed but stopped before writing the outcome. The older target still has the row.
        $pending = PrivateFiles::read($source->livePath());
        $marker = self::MARK . 'live.' . self::CONTACT;
        $mail = $this->root . '/mail/';
        $this->put($marker, $pending);
        $this->put(self::CONTACT, $pending);

        self::assertStringContainsString('original source', $this->command(1, self::ALL));
        self::assertSame($pending, PrivateFiles::read($mail . $marker));
        self::assertSame($pending, PrivateFiles::read($mail . self::CONTACT));
        self::assertSame([], glob($mail . '.replayed-*'));
        self::assertSame($id, self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));

        $source->markCommitted($op);
        $resolved = PrivateFiles::read($source->livePath());
        $this->put('.restore-deletions-latest.live.' . self::CONTACT, $resolved);
        $this->command(0, self::ALL);
        self::assertFalse(self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
        $joined = PrivateFiles::read($mail . self::CONTACT);
        self::assertNotSame('', $resolved);
        self::assertSame($resolved, substr($joined, 0, strlen($resolved)));
        self::assertStringNotContainsString('aborted', $joined);
        self::assertSame([], glob($mail . '.restore-deletions-*'));
    }

    public function testTheSiteCannotSupplyTheMissingEndOfASourceOutcome(): void
    {
        $source = new FilesystemContactDeletionLedger($this->root . '/source');
        $op = $source->beginDeletion($this->contact(), new \DateTimeImmutable());
        $source->markAborted($op);
        $site = PrivateFiles::read($source->livePath());
        $this->put(self::CONTACT, $site);
        $marker = self::MARK . 'live.' . self::CONTACT . self::PART;
        $this->put($marker, substr($site, 0, -8));
        self::assertStringContainsString('original source', $this->command(1, self::ALL));
        self::assertFileExists($this->root . '/mail/' . $marker);
    }

    public function testTornArchiveCannotProveAPendingInstallationPartCameFromTheArchive(): void
    {
        $source = new FilesystemContactDeletionLedger($this->root . '/source');
        $source->beginDeletion($this->contact(), new \DateTimeImmutable());
        $pending = PrivateFiles::read($source->livePath());
        $marker = self::MARK . 'archive.' . self::CONTACT;
        $part = '.' . self::CONTACT . self::PART;
        $prefix = substr($pending, 0, 8);
        $this->put($marker, $prefix);
        $this->put($part, $pending);

        self::assertStringContainsString('original source', $this->command(1, self::ALL));
        $mail = $this->root . '/mail/';
        self::assertSame($prefix, PrivateFiles::read($mail . $marker));
        self::assertSame($pending, PrivateFiles::read($mail . $part));
        self::assertFileDoesNotExist($mail . self::CONTACT);
        self::assertSame([], glob($mail . '.replayed-*'));
    }

    public function testRetryAfterMovingTheOnlySourceOutcome(): void
    {
        $mail = $this->root . '/mail/';
        $pending = self::MARK . 'live.' . self::CONTACT;
        $latest = '.restore-deletions-latest.live.' . self::CONTACT;
        $id = $this->contact();
        $source = new FilesystemContactDeletionLedger($this->root . '/source');
        $op = $source->beginDeletion($id, new \DateTimeImmutable());
        $this->put($pending, PrivateFiles::read($source->livePath()));
        $source->markCommitted($op);
        $resolved = PrivateFiles::read($source->livePath());
        $this->put($latest, $resolved);

        try {
            self::getContainer()->get(RecoverRestore::class)->recover(static function (string $step) use ($latest): void {
                if ('Saved ' . $latest === $step) {
                    throw new \LogicException('interrupted');
                }
            }, self::ALL);
            self::fail('Did not reach the first move.');
        } catch (\LogicException $error) {
            self::assertSame('interrupted', $error->getMessage());
        }
        self::assertFileDoesNotExist($mail . $latest);
        self::assertFileExists($mail . $pending);
        $before = PrivateFiles::read($mail . self::CONTACT);
        self::assertNotSame('', $resolved);
        self::assertSame($resolved, substr($before, 0, strlen($resolved)));
        $this->command(0, self::ALL);
        self::assertSame($before, PrivateFiles::read($mail . self::CONTACT));
        self::assertFalse(self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
        self::assertSame([], glob($mail . '.restore-deletions-*'));
        self::assertStringContainsString('No staged list', $this->command(0));
    }

    public function testChangedSavedInputAfterLastMoveKeepsBackupBlocked(): void
    {
        $mail = $this->root . '/mail/';
        $marker = self::MARK . 'jsonl';
        $this->put($marker, '');

        try {
            self::getContainer()->get(RecoverRestore::class)->recover(static function (string $step) use ($marker): void {
                if ('Saved ' . $marker === $step) {
                    throw new \LogicException('interrupted');
                }
            }, self::ALL);
            self::fail('Did not reach the last move.');
        } catch (\LogicException $error) {
            self::assertSame('interrupted', $error->getMessage());
        }
        $folder = $mail . '.restore-deletions-cleanup';
        self::assertSame([$folder], glob($mail . '.restore-deletions-*'));
        $saved = $folder . '/saved' . $marker;
        PrivateFiles::append($saved, 'changed');
        self::assertStringContainsString('Restoring staged files', $this->command(1, self::ALL));
        self::assertSame('changed', PrivateFiles::read($saved));
        self::assertFileExists($folder . '/source-resolution.json');
        self::assertFileDoesNotExist($mail . $marker);
    }

    #[\PHPUnit\Framework\Attributes\RunInSeparateProcess]
    #[\PHPUnit\Framework\Attributes\PreserveGlobalState(false)]
    public function testPartialReplayReadKeepsBackupBlockedUntilRetry(): void
    {
        require __DIR__ . '/../../Fixtures/FailNewsletterRead.php';

        $lookups = [];
        $subscribers = self::createStub(Subscribers::class);
        $subscribers->method('byId')->willReturnCallback(static function (string $id) use (&$lookups): ?Subscriber {
            $lookups[] = $id;

            return null;
        });
        self::getContainer()->set(Subscribers::class, $subscribers);

        $news = new FilesystemNewsletterErasureLedger($this->root . '/source');
        $ids = [Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122()];

        foreach ($ids as $id) {
            $news->record($id, new \DateTimeImmutable('2031-02-01'));
        }
        $bytes = PrivateFiles::read($news->livePath());
        $marker = self::MARK . 'live.' . self::NEWS;
        $this->put($marker, $bytes);

        $output = $this->command(1, self::ALL);
        self::assertStringContainsString('Replaying ' . self::NEWS, $output);
        self::assertStringNotContainsString('Draining', $output);
        $mail = $this->root . '/mail/';
        self::assertSame($bytes, PrivateFiles::read($mail . $marker));
        self::assertSame([], glob($mail . '.replayed-*'));
        self::assertSame([], $lookups);

        $this->command(0, self::ALL);
        self::assertSame($ids, $lookups);
        self::assertSame([], glob($mail . '.restore-deletions-*'));
    }

    #[\PHPUnit\Framework\Attributes\RunInSeparateProcess]
    #[\PHPUnit\Framework\Attributes\PreserveGlobalState(false)]
    public function testEarlyContactEofKeepsBackupBlockedUntilRetry(): void
    {
        require __DIR__ . '/../../Fixtures/FailContactRead.php';

        $source = new FilesystemContactDeletionLedger($this->root . '/source');
        $ids = [$this->contact(), $this->contact()];

        foreach ($ids as $id) {
            $source->markCommitted($source->beginDeletion($id, new \DateTimeImmutable()));
        }
        $bytes = PrivateFiles::read($source->livePath());
        $marker = self::MARK . 'live.' . self::CONTACT;
        $this->put($marker, $bytes);

        $output = $this->command(1, self::ALL);
        self::assertStringContainsString('Replaying ' . self::CONTACT, $output);
        self::assertStringNotContainsString('Draining', $output);
        $mail = $this->root . '/mail/';
        self::assertSame($bytes, PrivateFiles::read($mail . $marker));
        self::assertSame($bytes, PrivateFiles::read($mail . self::CONTACT));
        self::assertSame([], glob($mail . '.replayed-*'));
        self::assertSame($ids, array_keys($this->restored));

        $this->command(0, self::ALL);
        self::assertSame([], $this->restored);
        self::assertSame([], glob($mail . '.restore-deletions-*'));
    }

    private function prepare(ContainerInterface $container): void
    {
        // The parent process can hold SQLite's writer lock throughout an isolated read failure test.
        if (!in_array($this->name(), ['testPartialReplayReadKeepsBackupBlockedUntilRetry', 'testEarlyContactEofKeepsBackupBlockedUntilRetry'], true)) {
            return;
        }

        $container->set('app.limiter_lock_factory', new LockFactory(new InMemoryStore()));
        $requests = self::createStub(ContactRequests::class);
        $requests->method('add')->willReturnCallback(function (ContactRequest $request): void {
            $this->restored[$request->id] = $request;
        });
        $requests->method('get')->willReturnCallback(fn (string $id): ?ContactRequest => $this->restored[$id] ?? null);
        $requests->method('remove')->willReturnCallback(function (ContactRequest $request): void {
            unset($this->restored[$request->id]);
        });
        $container->set(ContactRequests::class, $requests);
    }

    private function put(string $name, string $bytes): void
    {
        PrivateFiles::append($this->root . '/mail/' . $name, $bytes);
    }

    private function contact(): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactRequests::class)->add(new ContactRequest($id, 'Visitor', 'visitor@example.test', 'Question', 'Message', 'en', ContactRequestStatus::Read, str_repeat('a', 64), hash('sha256', $id), [], new \DateTimeImmutable()));

        return $id;
    }

    /** @return array<string,string> */
    private function lists(): array
    {
        $lists = [];

        foreach ([self::CONTACT, self::NEWS, self::ACCOUNT] as $name) {
            $lists[$name] = PrivateFiles::read($this->root . '/mail/' . $name);
        }

        return $lists;
    }

    /** @param list<string> $reconciled */
    private function command(int $status, array $reconciled = []): string
    {
        $tester = new CommandTester(new Application(self::$kernel ?? throw new \LogicException())->find('app:restore:finish'));
        self::assertSame($status, $tester->execute([] === $reconciled ? [] : ['--reconciled' => $reconciled]), $tester->getDisplay());

        return $tester->getDisplay();
    }
}
