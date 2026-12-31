<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\DrainMailContentErasures;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailContentErasures;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Application\NameBlockedAddresses;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Mail\Infrastructure\Persistence\DoctrineForgetMailRecords;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Transaction;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Logging\Middleware;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\AbstractLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/** Retained suppression identities end at lift, including stale ORM snapshots and an erasure/lift interleaving. */
#[Group('critical')]
final class SuppressionRetentionTest extends KernelTestCase
{
    public function testActiveOffsetsUseTheSameStableOrderAndScopeAsTheCount(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $suppressions = self::getContainer()->get(MailSuppressions::class);
        $ids = [];
        $at = new \DateTimeImmutable('2031-03-04T10:00:00Z');

        for ($i = 0; $i < 225; ++$i) {
            $id = \sprintf('00000000-0000-4000-8000-%012d', $i);
            $ids[] = $id;
            $em->persist(new MailSuppression($id, 'offset-' . $i . '@example.invalid', 'hard_bounce', '5.1.1', $at->modify('+' . intdiv($i, 4) . ' seconds')));
        }
        $em->flush();
        $ids = array_reverse($ids);
        self::assertSame(225, $suppressions->countActive());
        self::assertSame(\array_slice($ids, 20, 25), array_column($suppressions->active(25, 20), 'id'));
        self::assertSame(\array_slice($ids, 200), array_column($suppressions->active(100, 200), 'id'));
        self::assertSame([], $suppressions->active(20, 225));
        self::assertTrue($suppressions->lift($ids[20], 'offset-actor', $at->modify('+1 day')));
        self::assertSame(224, $suppressions->countActive());
        self::assertSame(\array_slice($ids, 21, 25), array_column($suppressions->active(25, 20), 'id'));
    }

    public function testLiftUsesTheCurrentDatabaseAddressAndRetainsOnlyTheNonAddressAudit(): void
    {
        $container = self::getContainer();
        $suppressions = $container->get(MailSuppressions::class);
        $entry = new MailSuppression(Uuid::v7()->toRfc4122(), 'erased@example.org', 'hard_bounce', '5.1.1', new \DateTimeImmutable());
        $suppressions->add($entry);
        $container->get(ForgetMailRecords::class)->forgetAddressesWithoutReason([$entry->address]);
        self::assertSame('erased@example.org', $entry->address, 'The managed snapshot predates erasure.');
        self::assertTrue($suppressions->isSuppressed($entry->address));
        self::assertSame(1, $suppressions->countActive());
        self::assertSame([['id' => $entry->id, 'address' => null, 'reason' => 'hard_bounce', 'statusCode' => '5.1.1', 'createdAt' => $entry->createdAt->format(DATE_ATOM)]], $suppressions->active(10));
        self::assertSame([], $suppressions->active(10, 1));
        self::assertSame([], $suppressions->active(0), 'The historical zero limit still reads no rows.');
        $at = new \DateTimeImmutable('2031-03-04T10:00:00Z');
        self::assertTrue($suppressions->lift($entry->id, 'lift-actor', $at));
        self::assertFalse($suppressions->isSuppressed($entry->address));
        self::assertSame(0, $suppressions->countActive());
        self::assertSame([], $suppressions->active(10));
        self::assertFalse($suppressions->lift($entry->id, 'second-actor', $at->modify('+1 minute')));
        $em = $container->get(EntityManagerInterface::class);
        $em->flush();
        $row = $em->getConnection()->fetchAssociative('SELECT address, lifted_by, lifted_at FROM mail_suppression WHERE id = ?', [$entry->id], [Types::STRING]);
        self::assertIsArray($row);
        self::assertSame('lifted:' . $entry->id, $row['address'], 'Neither the erased address nor its HMAC survives lift or a stale flush.');
        self::assertSame('lift-actor', $row['lifted_by']);
        self::assertSame('2031-03-04 10:00:00', $row['lifted_at']);
    }

    public function testALiftBetweenErasureStatementsCannotLeavePlaintextOrAKeyedIdentity(): void
    {
        $container = self::getContainer();
        $suppressions = $container->get(MailSuppressions::class);
        $entry = new MailSuppression(Uuid::v7()->toRfc4122(), 'interleaved@example.org', 'hard_bounce', '5.1.1', new \DateTimeImmutable());
        $suppressions->add($entry);
        $keys = $container->get('app.mail.suppression_keys');
        self::assertInstanceOf(ClientKey::class, $keys);
        $key = 'anonymized:' . $keys->emailKey('mail-suppression|' . $entry->address);
        $old = new MailSuppression(Uuid::v7()->toRfc4122(), $key, 'hard_bounce', '5.1.1', new \DateTimeImmutable());
        $old->lift(new \DateTimeImmutable(), 'old-actor');
        $suppressions->add($old);
        $trigger = new class() extends AbstractLogger {
            public ?\Closure $lift = null;
            public int $mutations = 0;

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $sql = (string) ($context['sql'] ?? '');

                if (str_contains($sql, 'mail_suppression') && (str_starts_with($sql, 'UPDATE ') || str_starts_with($sql, 'DELETE ')) && 2 === ++$this->mutations && $this->lift instanceof \Closure) {
                    ($this->lift)();
                }
            }
        };
        $trigger->lift = static function () use ($suppressions, $entry): void {
            self::assertTrue($suppressions->lift($entry->id, 'interleaved-actor', new \DateTimeImmutable()));
        };
        $em = $container->get(EntityManagerInterface::class);
        $base = $em->getConnection();
        $racing = new EntityManager(new Connection($base->getParams(), new Middleware($trigger)->wrap($base->getDriver())), $em->getConfiguration());
        $forget = new DoctrineForgetMailRecords($racing, $container->get(MailContentErasures::class), $container->get(DrainMailContentErasures::class), $container->get(Transaction::class), $keys, $container->get(NameBlockedAddresses::class));
        $forget->forgetAddressesWithoutReason([$entry->address]);
        self::assertSame(2, $trigger->mutations, 'The deterministic lift runs at the actual statement boundary.');
        self::assertSame(0, (int) $base->fetchOne('SELECT COUNT(*) FROM mail_suppression WHERE address IN (?, ?)', [$entry->address, $key], [Types::STRING, Types::STRING]));
        self::assertSame('lifted:' . $entry->id, $base->fetchOne('SELECT address FROM mail_suppression WHERE id = ?', [$entry->id], [Types::STRING]));
        self::assertFalse($suppressions->isSuppressed($entry->address));
    }

    public function testLegacyAsciiLowercasingStillFindsAnExistingNonAsciiSuppression(): void
    {
        $suppressions = self::getContainer()->get(MailSuppressions::class);
        $raw = 'ÉCHO@example.org';
        $suppressions->add(new MailSuppression(Uuid::v7()->toRfc4122(), strtolower($raw), 'hard_bounce', '5.1.1', new \DateTimeImmutable()));
        self::assertNotSame(strtolower($raw), mb_strtolower($raw), 'This legacy fixture distinguishes ASCII-only from Unicode folding.');
        self::assertTrue($suppressions->isSuppressed($raw), 'Preserve existing stored blocks without changing address input validation.');
        self::getContainer()->get(ForgetMailRecords::class)->forgetAddressesWithoutReason([$raw]);
        self::assertTrue($suppressions->isSuppressed($raw), 'Erasure also recognizes the legacy stored form.');
    }
}
