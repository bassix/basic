<?php

declare(strict_types=1);

namespace App\Tests\Integration\Newsletter;

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Newsletter\Application\CampaignImages;
use App\Core\Newsletter\Application\Campaigns;
use App\Core\Newsletter\Application\ManageLists;
use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Application\Segments;
use App\Core\Newsletter\Application\WriteCampaign;
use App\Core\Newsletter\Infrastructure\Persistence\DoctrineCampaigns;
use App\Core\Newsletter\Infrastructure\Persistence\DoctrineNewsletterLists;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CampaignFixtures;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class CampaignTargetFenceTest extends KernelTestCase
{
    use CampaignFixtures;

    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();
    }

    /** @return iterable<string, array{bool, bool}> */
    public static function targets(): iterable
    {
        yield 'create with list' => [false, false];

        yield 'update with list' => [true, false];

        yield 'create with segment list' => [false, true];

        yield 'update with segment list' => [true, true];
    }

    #[DataProvider('targets')]
    public function testADeletionInTheFormerValidationToWriteGapRejectsTheTarget(bool $update, bool $segment): void
    {
        $c = self::getContainer();
        $manage = $c->get(ManageLists::class);
        $list = $manage->saveList(null, ['key' => 'news', 'names' => ['en' => 'News']], 'admin')['id'];
        $target = $this->target($list, $segment);
        $id = $update ? $c->get(WriteCampaign::class)->create(self::campaignBody(), 'admin') : null;
        $db = $c->get(Connection::class);
        $before = $db->fetchAllAssociative('SELECT id, target FROM newsletter_campaign ORDER BY id');
        // Test-only seam at the old gap: commit the deletion just before the writer starts its transaction.
        // Validation must now run after this point; a previously managed list must not count as proof of existence.
        self::assertNotNull($c->get(NewsletterLists::class)->byId($list));
        $contender = $c->get(MediaWriteLock::class)->lock(MediaWriteLock::WRITE);
        $transaction = new class($c->get(Transaction::class), static function () use ($contender, $manage, $list): void {
            self::assertFalse($contender->acquire(), 'Deletion must wait until the campaign transaction finishes.');
            $manage->deleteList($list, 'admin');
        }) implements Transaction {
            public bool $deleted = false;

            public function __construct(private readonly Transaction $inner, private readonly \Closure $beforeWriting)
            {
            }

            public function run(callable $work): mixed
            {
                return $this->inner->run($work);
            }

            public function runWriting(callable $work): mixed
            {
                ($this->beforeWriting)();
                $this->deleted = true;

                return $this->inner->runWriting($work);
            }

            public function afterCommit(callable $callback): void
            {
                $this->inner->afterCommit($callback);
            }
        };
        $write = new WriteCampaign($c->get(Campaigns::class), $transaction, $c->get(SiteBrandReader::class), $c->get(Clock::class), new NullLogger(), $c->get(NewsletterLists::class), $c->get(Segments::class), $c->get(CampaignImages::class), $c->get(MediaWriteLock::class));

        try {
            $body = self::campaignBody('Changed') + ['target' => $target, 'version' => 1];
            null === $id ? $write->create($body, 'admin') : $write->update($id, $body, 'admin');
            self::fail('A deleted list must not become a campaign target.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::Validation, $error->reason);
            self::assertSame([['field' => 'target.lists', 'code' => 'unknown_list']], $error->violations);
        }

        self::assertTrue($transaction->deleted);
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM newsletter_list WHERE id = ?', [$list]));
        self::assertSame($before, $db->fetchAllAssociative('SELECT id, target FROM newsletter_campaign ORDER BY id'));
        $this->assertNoMissingTargetLists($db);
    }

    #[DataProvider('targets')]
    public function testACommittedTargetRejectsListDeletion(bool $update, bool $segment): void
    {
        $c = self::getContainer();
        $manage = $c->get(ManageLists::class);
        $list = $manage->saveList(null, ['key' => 'news', 'names' => ['en' => 'News']], 'admin')['id'];
        $write = $c->get(WriteCampaign::class);
        $target = $this->target($list, $segment);

        if ($update) {
            $id = $write->create(self::campaignBody(), 'admin');
            // Keep the old targetless campaign managed while another unit of work assigns the target.
            $em = $c->get(EntityManagerInterface::class);
            $other = new EntityManager($em->getConnection(), $em->getConfiguration());
            $writer = new WriteCampaign(new DoctrineCampaigns($other), new DoctrineTransaction($other), $c->get(SiteBrandReader::class), $c->get(Clock::class), new NullLogger(), new DoctrineNewsletterLists($other), $c->get(Segments::class), $c->get(CampaignImages::class), $c->get(MediaWriteLock::class));
            $writer->update($id, self::campaignBody('Changed') + ['target' => $target, 'version' => 1], 'admin');
            self::assertNull($c->get(Campaigns::class)->byId($id)?->target(), 'The deleting unit of work still holds the old target.');
        } else {
            $id = $write->create(self::campaignBody() + ['target' => $target], 'admin');
        }
        $db = $c->get(Connection::class);
        $before = $db->fetchOne('SELECT target FROM newsletter_campaign WHERE id = ?', [$id]);

        try {
            $manage->deleteList($list, 'admin');
            self::fail('An unfinished campaign protects its target list.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::InUse, $error->reason);
            self::assertSame([['field' => 'id', 'code' => 'targeted_by_campaign']], $error->violations);
        }

        self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM newsletter_list WHERE id = ?', [$list]));
        self::assertSame($before, $db->fetchOne('SELECT target FROM newsletter_campaign WHERE id = ?', [$id]));
        $this->assertNoMissingTargetLists($db);
    }

    /** @return array{lists: list<string>, segmentId: string} */
    private function target(string $list, bool $segment): array
    {
        $id = $segment ? self::getContainer()->get(ManageLists::class)->saveSegment(null, ['name' => 'Readers', 'criteria' => ['list' => $list]], 'admin')['id'] : '';

        return ['lists' => $segment ? [] : [$list], 'segmentId' => $id];
    }

    private function assertNoMissingTargetLists(Connection $db): void
    {
        foreach ($db->fetchFirstColumn('SELECT target FROM newsletter_campaign WHERE target IS NOT NULL') as $json) {
            /** @var array{lists: list<string>, segment: array{criteria: array<string, string>}|null}|null $target */
            $target = json_decode((string) $json, true, flags: \JSON_THROW_ON_ERROR);
            $ids = $target['lists'] ?? [];

            if (isset($target['segment']['criteria']['list'])) {
                $ids[] = $target['segment']['criteria']['list'];
            }

            foreach ($ids as $id) {
                self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM newsletter_list WHERE id = ?', [$id]), 'Every persisted target list exists.');
            }
        }
    }
}
