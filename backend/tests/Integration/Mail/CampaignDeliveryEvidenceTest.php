<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\MailDeliveryTally;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailInternalRecipients;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Persistence\DoctrineMailDeliveryTally;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Logging\Middleware;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\AbstractLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Uid\Uuid;

final class CampaignDeliveryEvidenceTest extends KernelTestCase
{
    private const string PREFIX = 'c0123456789abcdr';

    public function testExactPageEvidenceAndFilteredKeysKeepAcceptanceSeparate(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $at = new \DateTimeImmutable('2026-11-01T12:00:00+00:00');
        $refs = [];
        $ids = [];

        foreach (MailIntentStatus::cases() as $n => $state) {
            $ref = self::PREFIX . str_pad((string) $n, 20, '0', STR_PAD_LEFT);
            $refs[] = $ref;
            $intent = MailIntent::queueWithId(Uuid::v7()->toRfc4122(), 'newsletter', $ref, 'visitor', 0 === $n ? 'CANARY-INTERNAL@example.org' : (1 === $n ? 'anonymized:canary-erased' : 'reader@example.org'), ['private' => 'canary-payload'], $at, null, null, transportRoute: 2 === $n ? 'sink' : null);

            if (MailIntentStatus::Queued !== $state) {
                $intent->claim('test', $at, 1);
            }
            match ($state) {
                MailIntentStatus::Accepted  => $intent->accept($at),
                MailIntentStatus::Failed    => $this->reject($intent, $at),
                MailIntentStatus::Cancelled => $intent->cancel('suppressed'),
                MailIntentStatus::Unknown   => $this->expire($intent, $at),
                default                     => null,
            };
            $em->persist($intent);
            $ids[] = $intent->id;
        }

        // Exact joins must reject both a nearby reference and an identical reference of another occasion.
        foreach ([['newsletter', substr($refs[0], 0, -1) . 'f'], ['other', $refs[0]], ['newsletter', 'c1123456789abcdr00000000000000000000']] as [$occasion, $ref]) {
            $em->persist(MailIntent::queueWithId(Uuid::v7()->toRfc4122(), $occasion, $ref, 'visitor', 'canary-foreign@example.org', [], $at, null, null));
        }

        foreach ([['01', 'policy', $at], ['02', 'delayed', $at], ['03', 'bounced', $at->modify('-1 hour')], ['04', 'delayed', $at->modify('+1 hour')]] as [$id, $state, $time]) {
            $em->persist(new MailEvent($id, $ids[2], 'delivery', $state, $time));
        }
        $em->persist(new MailEvent('05', $ids[0], 'delivery', 'policy', $at));
        $em->persist(new MailEvent('06', $ids[0], 'delivery', 'delayed', $at));
        $em->persist(new MailEvent('07', $ids[1], 'delivery', 'policy', $at));
        $em->persist(new MailEvent('08', $ids[1], 'filing', 'stored', $at->modify('+1 hour')));
        $em->flush();
        $em->clear();

        $logger = new class() extends AbstractLogger {
            public int $queries = 0;
            public function log($level, string|\Stringable $message, array $context = []): void
            {
                if (isset($context['sql'])) {
                    ++$this->queries;
                }
            }
        };
        $base = $em->getConnection();
        $reading = new EntityManager(new Connection($base->getParams(), new Middleware($logger)->wrap($base->getDriver())), $em->getConfiguration());
        $internal = new class() implements MailInternalRecipients {
            public function recipients(): array
            {
                return ['CaNaRy-InTeRnAl@Example.Org'];
            }
        };
        $tally = new DoctrineMailDeliveryTally($reading, self::getContainer()->get(\App\Core\Mail\Application\BulkMailPolicy::class), self::getContainer()->get(MailIntents::class), self::getContainer()->get(MessageBusInterface::class), $internal);
        self::assertSame(['canary-internal@example.org'], $tally->internalRecipientAddresses());
        $one = $tally->campaignEvidence([$refs[0]]);
        $oneQueries = $logger->queries;
        $logger->queries = 0;
        $all = $tally->campaignEvidence($refs);
        self::assertSame(1, $oneQueries);
        self::assertSame($oneQueries, $logger->queries, 'Reads stay constant per batch, not per intent/report.');
        self::assertCount(6, array_unique(array_column($all, 'intentId')));
        $sorted = $ids;
        sort($sorted);
        self::assertSame($sorted, array_column($all, 'intentId'), 'Equal timestamps use intent id.');
        $byRef = array_column($all, null, 'recordId');
        self::assertSame('internal', $one[0]['identity']);
        self::assertNotNull($one[0]['deliveryReport']);
        self::assertSame('delayed', $one[0]['deliveryReport']['kind'], 'Equal report times use report id.');
        self::assertSame('erased', $byRef[$refs[1]]['identity']);
        self::assertNotNull($byRef[$refs[1]]['deliveryReport']);
        self::assertSame('policy', $byRef[$refs[1]]['deliveryReport']['kind']);
        self::assertSame(['kind' => 'bounced', 'at' => $at->modify('-1 hour')->format(DATE_ATOM)], $byRef[$refs[2]]['deliveryReport']);
        self::assertSame($at->format(DATE_ATOM), $byRef[$refs[2]]['acceptedAt']);
        self::assertSame('sink', $byRef[$refs[2]]['route']);
        self::assertSame('other', $byRef[$refs[4]]['reason']);
        self::assertSame(3, $byRef[$refs[4]]['attempts']);
        self::assertSame('claim_expired_twice', $byRef[$refs[3]]['reason']);
        self::assertNull($byRef[$refs[4]]['acceptedAt']);
        self::assertNull($byRef[$refs[4]]['route']);
        self::assertNull($byRef[$refs[4]]['deliveryReport']);

        foreach (MailIntentStatus::cases() as $n => $state) {
            $expected = [$refs[$n]];

            if (MailIntentStatus::Queued === $state) {
                $expected[] = substr($refs[0], 0, -1) . 'f';
            }
            self::assertSame($expected, array_keys($tally->campaignRefs(self::PREFIX, $state->value)));
        }

        foreach (['any' => 3, 'none' => 4, 'bounced' => 1, 'policy' => 1, 'delayed' => 1] as $filter => $total) {
            $logger->queries = 0;
            self::assertCount($total, $tally->campaignRefs(self::PREFIX, report: $filter));
            self::assertSame(1, $logger->queries, 'Keys and both filters use one statement.');
        }
        self::assertSame([$refs[2] => 'recipient'], $tally->campaignRefs(self::PREFIX, 'accepted', 'bounced'));
        self::assertSame([], $tally->campaignRefs(self::PREFIX, 'failed', 'bounced'));
        self::assertSame([], $tally->campaignEvidence(['missing']));
        self::assertSame([], $tally->campaignEvidence([]));
        $keys = $tally->campaignRefs(self::PREFIX);
        self::assertCount(7, $keys, 'Keys include the orphan but reject the other campaign and occasion.');
        self::assertSame(['internal', 'erased', 'recipient', 'recipient', 'recipient', 'recipient', 'recipient'], array_values($keys));
        self::assertSame($refs, \array_slice(array_keys($keys), 0, 6), 'Intent time then id order.');
        self::assertStringNotContainsString('canary', strtolower(json_encode($all, JSON_THROW_ON_ERROR)));
        self::assertSame(0, $reading->getUnitOfWork()->size(), 'Evidence reads hydrate no private entities.');
    }

    public function testInvalidBoundsAndFiltersAreRejectedBeforeReading(): void
    {
        $tally = self::getContainer()->get(MailDeliveryTally::class);

        foreach ([['sending' => 'sent'], ['report' => 'other']] as $arguments) {
            try {
                $tally->campaignRefs(self::PREFIX, ...$arguments);
                self::fail('Invalid evidence filters were accepted.');
            } catch (\InvalidArgumentException) {
                $this->addToAssertionCount(1);
            }
        }

        foreach (['short', self::PREFIX . '%'] as $prefix) {
            try {
                $tally->campaignRefs($prefix);
                self::fail('Partial or wildcard campaign boundary was accepted.');
            } catch (\InvalidArgumentException) {
                $this->addToAssertionCount(1);
            }
        }
        $this->expectException(\InvalidArgumentException::class);
        $tally->campaignEvidence(array_fill(0, 51, 'ref'));
    }

    private function reject(MailIntent $intent, \DateTimeImmutable $at): void
    {
        foreach (range(1, 3) as $attempt) {
            $intent->reject('raw provider canary-private@example.org');

            if ($attempt < 3) {
                $intent->claim('retry', $at, 1);
            }
        }
    }

    private function expire(MailIntent $intent, \DateTimeImmutable $at): void
    {
        $intent->claim('takeover', $at->modify('+2 seconds'), 1);
        $intent->claim('expired', $at->modify('+4 seconds'), 1);
    }
}
