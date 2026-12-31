<?php

declare(strict_types=1);

namespace App\Tests\Integration\Comment;

use App\Core\Comment\Application\CommentAudit;
use App\Core\Comment\Application\Comments;
use App\Core\Comment\Application\TrashOldSpam;
use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Comment\Infrastructure\Persistence\DoctrineComments;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Tests\Support\ContentV4Kernel;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\LockWaitTimeoutException;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

/** One isolated SQLite fixture with real transactions, independent of DAMA's enclosing test transaction. */
#[Group('critical')]
#[Group('content-v4')]
final class SpamRetentionTransactionTest extends KernelTestCase
{
    public function testRetentionTakesTheSqliteWriteLeaseBeforeReadingAgainstAnUnrelatedMailWriter(): void
    {
        // Fresh connections bypass DAMA: both transactions and the contention are real.
        $path = tempnam(sys_get_temp_dir(), 'spam-retention-');
        self::assertIsString($path);
        $params = ['driver' => 'pdo_sqlite', 'path' => $path];
        $db = DriverManager::getConnection($params);
        $mail = DriverManager::getConnection($params);
        $configuration = self::getContainer()->get(EntityManagerInterface::class)->getConfiguration();
        $em = new EntityManager($db, $configuration);

        try {
            new SchemaTool($em)->createSchema([$em->getClassMetadata(Comment::class)]);
            $db->executeStatement('CREATE TABLE competing_mail_writer (id INTEGER PRIMARY KEY, attempts INTEGER)');
            $db->executeStatement('INSERT INTO competing_mail_writer VALUES (1, 0)');
            $clock = self::getContainer()->get(Clock::class);
            $old = new Comment(
                'old-spam',
                'post',
                'Post',
                'en',
                null,
                AuthorKind::Guest,
                null,
                'Reader',
                'guest@example.invalid',
                'Spam text',
                hash('sha256', 'Spam text'),
                CommentStatus::Spam,
                $clock->now()->modify('-31 days'),
            );
            $em->persist($old);
            $em->flush();
            $em->clear();
            // Control: a deferred reader cannot upgrade after the unrelated writer starts.
            $db->beginTransaction();
            $db->fetchOne('SELECT status FROM post_comment');
            $mail->beginTransaction();
            $mail->executeStatement('UPDATE competing_mail_writer SET attempts = 1');

            try {
                $db->executeStatement("UPDATE post_comment SET status = 'trash'");
                self::fail('The deferred reader unexpectedly upgraded.');
            } catch (LockWaitTimeoutException) {
                self::assertTrue($db->isTransactionActive());
            } finally {
                $db->rollBack();
                $mail->rollBack();
            }
            $mail->executeStatement('PRAGMA busy_timeout = 1');
            $real = new DoctrineComments($db, $em);
            $comments = self::createMock(Comments::class);
            $comments->expects(self::once())->method('oldSpam')->willReturnCallback(static function (\DateTimeImmutable $before) use ($real, $mail): array {
                $ids = $real->oldSpam($before);

                try {
                    $mail->executeStatement('UPDATE competing_mail_writer SET attempts = 2');
                    self::fail('An unrelated mail writer entered the retention transaction.');
                } catch (LockWaitTimeoutException) {
                    self::assertCount(1, $ids);
                }

                return $ids;
            });
            $comments->method('find')->willReturnCallback($real->find(...));
            $transaction = new DoctrineTransaction($em);
            $retention = new TrashOldSpam(
                $comments,
                $clock,
                $transaction,
                new CommentAudit($transaction, new NullLogger()),
                new LockFactory(new InMemoryStore()),
            );
            self::assertSame(1, $retention());
            self::assertSame('trash', $db->fetchOne('SELECT status FROM post_comment'));
            self::assertSame('Spam text', $db->fetchOne('SELECT message FROM post_comment'));
            $mail->executeStatement('UPDATE competing_mail_writer SET attempts = 3');
            self::assertSame(3, (int) $db->fetchOne('SELECT attempts FROM competing_mail_writer'));
        } finally {
            $em->close();
            $db->close();
            $mail->close();
            unlink($path);
        }
    }

    /** @param array<mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }
}
