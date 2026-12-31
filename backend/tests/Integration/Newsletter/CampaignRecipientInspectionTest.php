<?php

declare(strict_types=1);

namespace App\Tests\Integration\Newsletter;

use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailInternalRecipients;
use App\Core\Mail\Infrastructure\Persistence\DoctrineMailDeliveryTally;
use App\Core\Newsletter\Application\CampaignRecipientInspection;
use App\Core\Newsletter\Application\CampaignRecipientQuery;
use App\Core\Newsletter\Application\CampaignViews;
use App\Core\Newsletter\Application\EraseSubscriber;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Infrastructure\Persistence\DoctrineCampaignRecipients;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Logging\Middleware;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\AbstractLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Messenger\MessageBusInterface;

final class CampaignRecipientInspectionTest extends KernelTestCase
{
    use \App\Tests\Support\CampaignRecipientFixtures;

    private const array POLICY = ['address' => true, 'subscriber' => true, 'retry' => true, 'module' => true];

    public function testCompleteUniverseFiltersPrivacyOrderingAndConstantPageReads(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $at = new \DateTimeImmutable('2026-11-01T12:00:00Z');
        $campaign = $this->recipientCampaign($em, $at, 240);
        $small = $this->recipientCampaign($em, $at, 24);
        $em->flush();
        $aggregate = self::getContainer()->get(CampaignViews::class)->counters($campaign);
        self::assertSame(236, $aggregate['selected']);
        self::assertSame(1, $aggregate['erased'] ?? null, 'The erased failed intent is reported without increasing the sent denominator.');
        self::assertSame(210, $aggregate['failed']);
        self::assertSame(7, $aggregate['suppressed'], 'Preselection skips remain only in the campaign counters.');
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
                return ['user0@example.org', 'UsEr235@Example.Org'];
            }
        };
        $recipients = new DoctrineCampaignRecipients($reading);
        $tally = new DoctrineMailDeliveryTally($reading, self::getContainer()->get(\App\Core\Mail\Application\BulkMailPolicy::class), self::getContainer()->get(MailIntents::class), self::getContainer()->get(MessageBusInterface::class), $internal);
        $inspection = new CampaignRecipientInspection($recipients, $tally);
        $before = $this->snapshot($base);
        $first = $inspection->of($campaign, new CampaignRecipientQuery(limit: 20), self::POLICY, $aggregate);
        self::assertSame(4, $logger->queries);
        self::assertSame($aggregate, $first['aggregate']);
        self::assertTrue($first['canSearch']);
        self::assertTrue($first['retryAvailable']);

        foreach ([[$campaign, 5, 50], [$small, 1, 20]] as [$subject, $page, $limit]) {
            $logger->queries = 0;
            $inspection->of($subject, new CampaignRecipientQuery($page, $limit), self::POLICY, $aggregate);
            self::assertSame(4, $logger->queries, '24 and 240 rows, first and last page use identical statement counts.');
        }
        $expected = $recipients->refsOf($campaign->id);
        $selectionOrder = array_map(static fn (int $n): string => CampaignRecipient::refOf($campaign->id, sprintf('01900000-0000-7000-0240-%012d', $n)), range(0, 235));
        self::assertSame($selectionOrder, $expected, 'Equal selection times use selection id as the tiebreaker.');
        $orphans = array_diff(array_keys($tally->campaignRefs(CampaignRecipient::prefix($campaign->id) . 'r')), $expected);
        self::assertSame(array_map(static fn (int $n): string => CampaignRecipient::refOf($campaign->id, sprintf('01900000-0000-7000-0240-%012d', $n)), range(236, 239)), array_values($orphans), 'Orphans keep intent time then id order.');
        $expected = [...$expected, ...$orphans];

        foreach ([20, 25, 50] as $limit) {
            foreach (['' => 240, 'failed' => 210] as $sending => $total) {
                $seen = [];

                for ($page = 1; $page <= (int) ceil($total / $limit); ++$page) {
                    $result = $inspection->of($campaign, new CampaignRecipientQuery($page, $limit, '' === $sending ? null : $sending), self::POLICY, $aggregate);
                    self::assertSame($total, $result['total']);
                    array_push($seen, ...array_column($result['items'], 'id'));
                }
                self::assertCount($total, array_unique($seen));
                self::assertSame('' === $sending ? $expected : \array_slice($expected, 0, 210), $seen);
            }
        }
        $combined = $inspection->of($campaign, new CampaignRecipientQuery(limit: 1, sending: 'failed', report: 'bounced', q: 'USER20'), self::POLICY, $aggregate);
        self::assertSame(3, $combined['total']);
        self::assertCount(1, $combined['items']);
        self::assertSame('user201@example.org', ($combined['items'][0]['address'] ?? null));
        self::assertSame('queued', $first['items'][2]['sending'], 'The first intent wins when all states match.');
        $duplicate = $inspection->of($campaign, new CampaignRecipientQuery(sending: 'failed', q: 'user2@'), self::POLICY, $aggregate);
        self::assertSame(1, $duplicate['total'], 'Multiple intents never duplicate a selection.');
        self::assertSame('failed', $duplicate['items'][0]['sending'], 'Details belong to the intent that passed the filters.');

        foreach (['user0@', 'user1@', 'user235@', 'orphan-canary', 'user234@'] as $q) {
            self::assertSame(0, $inspection->of($campaign, new CampaignRecipientQuery(q: $q), self::POLICY, $aggregate)['total'], $q);
        }

        foreach (['%', '_', '!', 'LITERAL!_%'] as $q) {
            $literal = $inspection->of($campaign, new CampaignRecipientQuery(q: $q), self::POLICY, $aggregate);
            self::assertSame(1, $literal['total'], 'Wildcards match literal visible characters only.');
            self::assertSame('literal!_%@example.org', ($literal['items'][0]['address'] ?? null));
        }
        $private = $first['items'];
        self::assertSame(['internal', 'anonymous'], array_column(\array_slice($private, 0, 2), 'identity'));
        self::assertArrayNotHasKey('address', $private[0]);
        self::assertArrayNotHasKey('address', $private[1]);
        self::assertNull($private[0]['subscriberId']);
        self::assertNull($private[1]['subscriberId']);
        $last = $inspection->of($campaign, new CampaignRecipientQuery(100000, 20), self::POLICY, $aggregate);
        self::assertSame(12, $last['page']);
        self::assertNull($last['items'][14]['subscriberId'], 'A deleted subscriber is anonymous even with a retained selection.');
        self::assertSame('anonymous', $last['items'][14]['identity']);
        self::assertNull($last['items'][15]['intentId'], 'Another occasion does not fill missing evidence.');
        self::assertNull($last['items'][15]['sending']);
        self::assertSame('internal', $last['items'][15]['identity']);
        self::assertNull($last['items'][15]['subscriberId']);
        self::assertArrayNotHasKey('address', $last['items'][15]);
        self::assertSame(array_values($orphans), array_column(\array_slice($last['items'], -4), 'ref'));
        self::assertSame(['anonymous'], array_values(array_unique(array_column(\array_slice($last['items'], -4), 'identity'))));
        self::assertStringNotContainsString('canary', json_encode($last, JSON_THROW_ON_ERROR));
        self::assertSame(239, $inspection->of($campaign, new CampaignRecipientQuery(report: 'none'), self::POLICY, $aggregate)['total'] + $inspection->of($campaign, new CampaignRecipientQuery(report: 'any'), self::POLICY, $aggregate)['total'], 'A selection without an intent matches only both all filters.');
        $restricted = $inspection->of($campaign, new CampaignRecipientQuery(), array_fill_keys(array_keys(self::POLICY), false), $aggregate);
        self::assertFalse($restricted['canSearch']);
        self::assertFalse($restricted['retryAvailable']);
        self::assertSame([], array_column($restricted['items'], 'address'));
        self::assertSame([null], array_values(array_unique(array_column($restricted['items'], 'subscriberId'))));
        $outbox = $inspection->of($campaign, new CampaignRecipientQuery(), array_replace(self::POLICY, ['subscriber' => false, 'module' => false]), $aggregate);
        self::assertSame('user2@example.org', ($outbox['items'][2]['address'] ?? null));
        self::assertNull($outbox['items'][2]['subscriberId']);
        $logger->queries = 0;

        try {
            $inspection->of($campaign, new CampaignRecipientQuery(q: 'secret'), array_replace(self::POLICY, ['address' => false]), $aggregate);
            self::fail('Unauthorized search was accepted.');
        } catch (\InvalidArgumentException) {
            self::assertSame(0, $logger->queries, 'Search is refused before it can affect totals.');
        }
        self::assertSame(0, $reading->getUnitOfWork()->size());
        self::assertSame($before, $this->snapshot($base), 'Inspection never changes Mail, queue or subscribers.');

        // Retry deliberately moves the current selection time; there is no historical timestamp.
        $recipients->recharge([$expected[2]], $at->modify('+1 day'));
        self::assertSame($expected[2], $recipients->refsOf($campaign->id)[235]);
        self::getContainer()->get(EraseSubscriber::class)->erase('user2@example.org');
        $erased = $inspection->of($campaign, new CampaignRecipientQuery(sending: 'failed'), self::POLICY, $aggregate);
        self::assertSame(210, $erased['total']);
        $end = $inspection->of($campaign, new CampaignRecipientQuery(100000, 50, 'failed'), self::POLICY, $aggregate);
        self::assertSame($expected[2], $end['items'][9]['ref']);
        self::assertSame('anonymous', $end['items'][9]['identity']);
        self::assertArrayNotHasKey('address', $end['items'][9]);
        self::assertSame(0, $inspection->of($campaign, new CampaignRecipientQuery(q: 'user2@'), self::POLICY, $aggregate)['total']);
    }

    public function testQueryGrammarAndBatchBounds(): void
    {
        foreach ([
            static fn (): CampaignRecipientQuery => new CampaignRecipientQuery(page: 0),
            static fn (): CampaignRecipientQuery => new CampaignRecipientQuery(page: 100001),
            static fn (): CampaignRecipientQuery => new CampaignRecipientQuery(limit: 0),
            static fn (): CampaignRecipientQuery => new CampaignRecipientQuery(limit: 51),
            static fn (): CampaignRecipientQuery => new CampaignRecipientQuery(sending: 'sent'),
            static fn (): CampaignRecipientQuery => new CampaignRecipientQuery(report: 'other'),
            static fn (): CampaignRecipientQuery => new CampaignRecipientQuery(q: str_repeat('a', 121)),
            static fn (): CampaignRecipientQuery => new CampaignRecipientQuery(q: "x\ny"),
            static fn (): CampaignRecipientQuery => new CampaignRecipientQuery(q: "x\u{0085}y"),
        ] as $build) {
            try {
                $build();
                self::fail('Invalid query accepted.');
            } catch (\InvalidArgumentException) {
                $this->addToAssertionCount(1);
            }
        }
        self::assertSame('example.org', new CampaignRecipientQuery(limit: 1, q: ' EXAMPLE.ORG ')->q);
        $this->expectException(\InvalidArgumentException::class);
        new DoctrineCampaignRecipients(self::getContainer()->get(EntityManagerInterface::class))->identitiesOf(array_fill(0, 51, 'ref'));
    }

    /** @return list<list<array<string,mixed>>> */
    private function snapshot(Connection $db): array
    {
        return array_map(static fn (string $table): array => $db->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY id'), ['mail_intent', 'messenger_messages', 'newsletter_subscriber', 'newsletter_campaign_recipient']);
    }
}
