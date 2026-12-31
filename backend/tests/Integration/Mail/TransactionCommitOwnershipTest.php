<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Persistence\FilesystemMailSnapshotStore;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use Doctrine\Common\EventManager;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/** Fresh DBAL connections bypass DAMA's driver isolation: these commit/rollback boundaries are real. */
#[Group('critical')]
final class TransactionCommitOwnershipTest extends KernelTestCase
{
    /** @return iterable<string,array{string}> */
    public static function boundaries(): iterable
    {
        yield 'unmanaged outer rollback' => ['unmanaged'];

        yield 'managed nested commit' => ['commit'];

        yield 'managed nested rollback' => ['rollback'];

        yield 'unbalanced transaction created inside work' => ['unbalanced'];
    }

    #[DataProvider('boundaries')]
    public function testOnlyAnActualOwningCommitCanEraseMimeAndCommitTheDeletionJournal(string $boundary): void
    {
        $default = self::getContainer()->get(EntityManagerInterface::class);
        self::assertInstanceOf(EntityManagerInterface::class, $default);
        $connection = DriverManager::getConnection($default->getConnection()->getParams());
        $events = $default->getEventManager();
        self::assertInstanceOf(EventManager::class, $events);
        $em = new EntityManager($connection, $default->getConfiguration(), $events);
        $transaction = new DoctrineTransaction($em);
        $native = $connection->getNativeConnection();
        self::assertInstanceOf(\PDO::class, $native);
        self::assertFalse($native->inTransaction(), 'This proof must not join DAMA physical test isolation.');
        $root = realpath(sys_get_temp_dir()) . '/mail-commit-owner-' . bin2hex(random_bytes(8));
        $store = new FilesystemMailSnapshotStore($root);
        $ledger = new FilesystemContactDeletionLedger($root);
        $id = Uuid::v7()->toRfc4122();
        $intentId = Uuid::v7()->toRfc4122();
        $now = new \DateTimeImmutable('2031-03-01T00:00:00Z');
        $intent = MailIntent::queueWithId($intentId, 'contact-reply', $id, 'visitor', 'synthetic@example.invalid', [], $now, null, null);
        $intent->claim('synthetic-worker', $now, 60);
        $bytes = 'Message-ID: <' . $intentId . "@basic.invalid>\r\nX-Basic-Intent: " . $intentId . "\r\n\r\nSynthetic preserved original\r\n";
        $staged = $store->stage($intent, $bytes, ['subject' => 'Synthetic', 'html' => '<p>Synthetic</p>', 'text' => 'Synthetic']);
        $intent->prepare($staged['path'], hash('sha256', $bytes), $staged['sidecarSha256'], \strlen($bytes), $intentId . '@basic.invalid', 'Synthetic');
        $em->persist($intent);
        $em->flush();
        $connection->insert('contact_request', ['id' => $id, 'name' => 'Synthetic', 'email' => 'synthetic@example.invalid', 'subject' => null, 'message' => 'Synthetic preserved request', 'locale' => 'en', 'status' => 'read', 'ip_hash' => str_repeat('a', 64), 'content_hash' => str_repeat('b', 64), 'extra' => '[]', 'created_at' => '2031-03-01 00:00:00']);
        $workRan = false;
        $callbacks = [];
        $operation = null;
        $work = static function () use ($connection, $id, $intentId, $now, $transaction, $ledger, $store, $intent, &$workRan, &$callbacks, &$operation): void {
            $workRan = true;
            $operation = $ledger->beginDeletion($id, $now);
            $connection->delete('contact_request', ['id' => $id]);
            $connection->insert('contact_deletion', ['id' => $id, 'deleted_at' => '2031-03-01 00:00:00']);
            $connection->update('mail_intent', ['snapshot_path' => null, 'snapshot_sha256' => null, 'snapshot_sidecar_sha256' => null, 'snapshot_size' => null], ['id' => $intentId]);
            $transaction->afterCommit(static function () use ($connection, $store, $intent, $ledger, &$callbacks, $operation): void {
                $native = $connection->getNativeConnection();
                self::assertInstanceOf(\PDO::class, $native);
                $callbacks[] = ['dbal' => $connection->isTransactionActive(), 'native' => $native->inTransaction()];
                $store->delete($intent);
                $ledger->markCommitted($operation);
            });
        };
        $rejected = false;

        try {
            if ('unmanaged' === $boundary) {
                $connection->beginTransaction();
            }

            try {
                if ('unmanaged' === $boundary) {
                    $transaction->runWriting($work);
                } else {
                    $transaction->run(function () use ($transaction, $work, $boundary, $store, $intent, $connection): void {
                        $transaction->runWriting($work);
                        self::assertNotEmpty($store->read($intent), 'Nested logical completion must not erase before its owner commits.');

                        if ('rollback' === $boundary) {
                            throw new \RuntimeException('Synthetic owning rollback.');
                        }

                        if ('unbalanced' === $boundary) {
                            $connection->beginTransaction();
                        }
                    });
                }
            } catch (\LogicException $error) {
                self::assertContains($error->getMessage(), ['A managed transaction cannot join an unmanaged database transaction.', 'Managed callbacks require the actual outer database commit.']);
                $rejected = true;
            } catch (\RuntimeException $error) {
                self::assertSame('Synthetic owning rollback.', $error->getMessage());
            } finally {
                while ($connection->isTransactionActive()) {
                    $connection->rollBack();
                }
            }
            $committed = 'commit' === $boundary;
            $file = $root . '/' . $staged['path'];
            self::assertSame($committed ? false : $id, $connection->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
            self::assertSame($committed ? null : $staged['path'], $connection->fetchOne('SELECT snapshot_path FROM mail_intent WHERE id = ?', [$intentId]));
            self::assertSame($committed, !is_file($file), 'A rolled-back database must retain its referenced MIME.');
            self::assertSame($committed ? [['dbal' => false, 'native' => false]] : [], $callbacks, 'Destructive callbacks require a completed real outer commit.');
            self::assertSame('unmanaged' !== $boundary, $workRan);
            self::assertSame(in_array($boundary, ['unmanaged', 'unbalanced'], true), $rejected);

            if ($committed) {
                self::assertSame([$id], $ledger->entriesFrom($ledger->livePath()));
            } elseif ('unmanaged' === $boundary) {
                self::assertFileDoesNotExist($ledger->livePath());
            } else {
                self::assertIsString($operation);
                self::assertSame([$operation => $id], $ledger->pendingFrom($ledger->livePath()));
                $ledger->markAborted($operation);
                self::assertSame([], $ledger->entriesFrom($ledger->livePath()));
                self::assertSame($bytes, file_get_contents($file));
            }
        } finally {
            $connection->delete('mail_intent', ['id' => $intentId]);
            $connection->delete('contact_request', ['id' => $id]);
            $connection->delete('contact_deletion', ['id' => $id]);
            $store->delete($intent);
            @unlink($ledger->livePath());
            @unlink($root . '/.snapshot.lock');
            @rmdir($root . '/2031/03');
            @rmdir($root . '/2031');
            @rmdir($root);
            $connection->close();
        }
    }
}
