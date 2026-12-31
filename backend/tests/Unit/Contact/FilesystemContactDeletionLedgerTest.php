<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class FilesystemContactDeletionLedgerTest extends TestCase
{
    private const string ID = '019a1000-0000-7000-8000-000000000101';
    private const string OPERATION = '019a1000-0000-7000-8000-000000000102';

    /** @return iterable<string, array{string}> */
    public static function outcomes(): iterable
    {
        yield 'committed' => ['committed'];

        yield 'aborted' => ['aborted'];
    }

    public function testFirstAndExistingPublicationsSyncEveryCreatedAncestorAfterTheCompleteFile(): void
    {
        $base = realpath(sys_get_temp_dir()) . '/contact-ledger-durable-' . bin2hex(random_bytes(8));
        $directory = $base . '/new/ledger';
        $seen = [];
        $ledger = new FilesystemContactDeletionLedger($directory, static function (mixed $stream) use ($directory, &$seen): bool {
            self::assertIsResource($stream);
            $seen[] = stream_get_meta_data($stream)['uri'] ?? throw new \LogicException('Native directory URI missing.');
            $content = file_get_contents($directory . '/deletions.jsonl');
            self::assertIsString($content);
            self::assertStringEndsWith("\n", $content, 'The complete file must precede directory acknowledgment.');

            return fsync($stream);
        });

        try {
            $first = $ledger->beginDeletion(self::ID, new \DateTimeImmutable('2031-03-02T12:00:00Z'));
            self::assertSame([$directory, $base . '/new', $base, \dirname($base)], \array_slice($seen, 0, 4));
            $seen = [];
            $ledger->markAborted($first);
            self::assertSame([$directory, $base . '/new', $base, \dirname($base)], \array_slice($seen, 0, 4));
            $seen = [];
            $second = $ledger->beginDeletion(self::ID, new \DateTimeImmutable('2031-03-02T12:01:00Z'));
            self::assertNotSame($first, $second);
            self::assertContains($directory, $seen);
            $ledger->markCommitted($second);
            self::assertSame([self::ID], $ledger->entriesFrom($ledger->livePath()));
        } finally {
            @unlink($directory . '/deletions.jsonl');
            @unlink($directory . '/.snapshot.lock');
            @rmdir($directory);
            @rmdir($base . '/new');
            @rmdir($base);
        }
    }

    #[DataProvider('outcomes')]
    public function testFailedTerminalPublicationCanBeRetriedWithoutDuplicateOrConflictingOutcomes(string $outcome): void
    {
        $directory = realpath(sys_get_temp_dir()) . '/contact-ledger-durable-' . bin2hex(random_bytes(8));
        $normal = new FilesystemContactDeletionLedger($directory);
        $operation = $normal->beginDeletion(self::ID, new \DateTimeImmutable('2031-03-02T12:00:00Z'));
        $state = new \stdClass();
        $state->fail = true;
        $attempts = 0;
        $ledger = new FilesystemContactDeletionLedger($directory, static function (mixed $stream) use ($state, &$attempts): bool {
            self::assertIsResource($stream);
            ++$attempts;

            return !$state->fail && fsync($stream);
        });
        $acknowledge = static function () use ($ledger, $operation, $outcome): void {
            if ('committed' === $outcome) {
                $ledger->markCommitted($operation);
            } else {
                $ledger->markAborted($operation);
            }
        };

        try {
            try {
                $acknowledge();
                self::fail('Directory failure must prevent terminal acknowledgment.');
            } catch (\RuntimeException $error) {
                self::assertSame('Contact deletion journal directory sync failed.', $error->getMessage());
            }
            $written = file_get_contents($ledger->livePath());
            self::assertIsString($written);
            self::assertSame([], $ledger->pendingFrom($ledger->livePath()));
            $state->fail = false;
            $before = $attempts;
            $acknowledge();
            $acknowledge();
            self::assertGreaterThan($before, $attempts, 'Recorded outcomes still repeat the durability boundary.');
            self::assertSame($written, file_get_contents($ledger->livePath()), 'Retry must not append an invalid duplicate outcome.');
            self::assertSame('committed' === $outcome ? [self::ID] : [], $ledger->entriesFrom($ledger->livePath()));

            try {
                if ('committed' === $outcome) {
                    $ledger->markAborted($operation);
                } else {
                    $ledger->markCommitted($operation);
                }
                self::fail('A terminal outcome cannot be changed by retry.');
            } catch (\RuntimeException $error) {
                self::assertSame('Contact deletion outcome conflicts with its recorded state.', $error->getMessage());
            }
            self::assertSame($written, file_get_contents($ledger->livePath()));
        } finally {
            @unlink($directory . '/deletions.jsonl');
            @unlink($directory . '/.snapshot.lock');
            @rmdir($directory);
        }
    }

    public function testThePrivateJournalContainsOnlyIdsAndTimesAndRejectsMalformedReplayInput(): void
    {
        $directory = realpath(sys_get_temp_dir()) . '/contact-ledger-' . bin2hex(random_bytes(8));
        $ledger = new FilesystemContactDeletionLedger($directory);
        $id = '019a1000-0000-7000-8000-000000000101';

        try {
            $operationId = $ledger->beginDeletion($id, new \DateTimeImmutable('2031-03-02 12:00:00+00:00'));
            $path = $directory . '/deletions.jsonl';
            self::assertSame([$operationId => $id], $ledger->pendingFrom($path));
            $ledger->markCommitted($operationId);
            self::assertSame([$id], $ledger->entriesFrom($path));
            self::assertSame(0, fileperms($path) & 077);
            $content = file_get_contents($path);
            self::assertIsString($content);
            $lines = explode("\n", trim($content));
            self::assertSame(['id' => $id, 'at' => '2031-03-02T12:00:00+00:00', 'op' => $operationId, 'state' => 'pending'], json_decode($lines[0], true, 3, \JSON_THROW_ON_ERROR));
            self::assertSame(['op' => $operationId, 'state' => 'committed'], json_decode($lines[1], true, 3, \JSON_THROW_ON_ERROR));
            self::assertStringNotContainsString('message', $content);
            file_put_contents($path, $content . 'truncated');
            $this->expectException(\RuntimeException::class);
            $ledger->entriesFrom($path);
        } finally {
            @unlink($directory . '/deletions.jsonl');
            @unlink($directory . '/.snapshot.lock');
            @rmdir($directory);
        }
    }

    public function testAnInterruptedOrLegacyDeletionCannotBeReplayedAsCommitted(): void
    {
        $directory = realpath(sys_get_temp_dir()) . '/contact-ledger-' . bin2hex(random_bytes(8));
        $ledger = new FilesystemContactDeletionLedger($directory);
        $id = '019a1000-0000-7000-8000-000000000101';

        try {
            $operationId = $ledger->beginDeletion($id, new \DateTimeImmutable('2031-03-02 12:00:00+00:00'));
            $path = $ledger->livePath();

            try {
                $ledger->entriesFrom($path);
                self::fail('Pending operations must block restore.');
            } catch (\RuntimeException $error) {
                self::assertStringContainsString('Unresolved', $error->getMessage());
            }

            $ledger->markAborted($operationId);
            self::assertSame([], $ledger->entriesFrom($path));
            file_put_contents($path, "{\"id\":\"$id\",\"at\":\"2031-03-02T12:00:00+00:00\"}\n");
            $this->expectException(\RuntimeException::class);
            $ledger->entriesFrom($path);
        } finally {
            @unlink($directory . '/deletions.jsonl');
            @unlink($directory . '/.snapshot.lock');
            @rmdir($directory);
        }
    }

    /** @return iterable<string, array{string, string}> */
    public static function invalidJournal(): iterable
    {
        $pending = sprintf('{"id":"%s","at":"2031-03-02T12:00:00+00:00","op":"%s","state":"pending"}', self::ID, self::OPERATION) . "\n";
        $committed = sprintf('{"op":"%s","state":"committed"}', self::OPERATION) . "\n";

        yield 'unresolved pending operation' => [$pending, 'Unresolved contact deletion operations'];

        yield 'legacy identifier and time without a commit outcome' => [sprintf('{"id":"%s","at":"2031-03-02T12:00:00+00:00"}', self::ID) . "\n", 'ambiguous legacy'];

        yield 'orphan terminal outcome' => [$committed, 'Invalid contact deletion ledger outcome'];

        yield 'duplicate terminal outcome' => [$pending . $committed . $committed, 'Invalid contact deletion ledger outcome'];
    }

    #[DataProvider('invalidJournal')]
    public function testReplayRejectsInvalidJournalShapes(string $content, string $error): void
    {
        $directory = realpath(sys_get_temp_dir()) . '/contact-ledger-' . bin2hex(random_bytes(8));
        $path = $directory . '/deletions.jsonl';

        try {
            self::assertTrue(mkdir($directory, 0700));
            self::assertSame(strlen($content), file_put_contents($path, $content));
            self::assertTrue(chmod($path, 0600));

            try {
                new FilesystemContactDeletionLedger($directory)->entriesFrom($path);
                self::fail('Invalid journal input must not become replayable.');
            } catch (\RuntimeException $exception) {
                self::assertStringContainsString($error, $exception->getMessage());
            }
        } finally {
            @unlink($path);
            @rmdir($directory);
        }
    }
}
