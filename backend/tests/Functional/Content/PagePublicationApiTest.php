<?php

declare(strict_types=1);

namespace App\Tests\Functional\Content;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Application\PagePublication;
use App\Core\Content\Infrastructure\Scheduler\PromoteScheduledPages;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\PermissionRoles;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Module\ModuleRegistry;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PublicationMedia;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\UpgradeQueries;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('content-v4')]
#[Group('critical')]
final class PagePublicationApiTest extends ApiTestCase
{
    use StaffAccounts;
    use PublicationMedia;
    #[\Override] protected static ?bool $alwaysBootKernel = true;
    protected function tearDown(): void
    {
        $this->cleanPublicationMedia();
        parent::tearDown();
    }

    public function testPublicationTrimsBothHistoriesAndDiscardKeepsSharedContent(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $first = $this->create($client, 'keep-history');
        $content = $first['contents'][0]['contentId'];
        $second = $this->create($client, 'keep-shared', $content);
        $db = self::getContainer()->get(Connection::class);
        $this->publish($client, $second['id'], 'en');
        $original = $db->fetchOne("SELECT published_snapshot_id FROM content_language_state WHERE content_id = ? AND locale = 'en'", [$content]);

        for ($i = 0; $i < 13; ++$i) {
            $this->publish($client, $first['id'], 'en');
        }

        foreach (['page' => $first['id'], 'content' => $content] as $kind => $id) {
            self::assertSame(10, (int) $db->fetchOne("SELECT COUNT(*) FROM {$kind}_snapshot WHERE {$kind}_id = ? AND locale = 'en'", [$id]));
            self::assertSame(2, (int) $db->fetchOne("SELECT COUNT(*) FROM {$kind}_snapshot s JOIN {$kind}_language_state l ON s.id IN (l.draft_snapshot_id,l.published_snapshot_id) WHERE l.{$kind}_id = ? AND l.locale = 'en'", [$id]));
        }
        self::assertFalse($db->fetchOne('SELECT id FROM content_snapshot WHERE id = ?', [$original]));
        $this->discard($client, $first['id'], 13);
        $clock->advance(31 * 86400);
        self::getContainer()->get(PromoteScheduledPages::class)();
        self::assertSame(10, (int) $db->fetchOne("SELECT COUNT(*) FROM content_snapshot WHERE content_id = ? AND locale = 'en'", [$content]));
        self::assertStringContainsString('Original English', $client->request('GET', '/api/pages/en/keep-shared')->getContent());
    }

    public function testLiveLayoutKeepsSharedTextAfterTheWorkingCopyDropsIt(): void
    {
        $client = $this->editor();
        $first = $this->create($client, 'discard-owner');
        $second = $this->create($client, 'live-layout', $first['contents'][0]['contentId']);
        $this->publish($client, $first['id'], 'en');
        $this->publish($client, $second['id'], 'en');
        $body = $this->change($client->request('GET', '/api/admin/pages/' . $second['id'])->toArray());
        $body['contents'] = [];
        self::assertSame(200, $this->save($client, $second['id'], $body)->getStatusCode());

        $this->discard($client, $first['id'], 1);
        self::assertStringContainsString('Original English', $client->request('GET', '/api/pages/en/live-layout')->getContent());
    }

    public function testDiscardReleasesBothHistoriesEvenWhenTheLanguageIsLaterDisabled(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $page = $this->create($client, 'discard-history');
        $live = $this->create($client, 'live-history');
        $this->publish($client, $live['id'], 'en');

        for ($i = 0; $i < 13; ++$i) {
            $this->publish($client, $page['id'], 'en');
        }
        $this->discard($client, $page['id'], 13);
        $clock->advance(29 * 86400);
        self::getContainer()->get(PromoteScheduledPages::class)();
        $this->assertHistory($page, 10);

        self::ensureKernelShutdown();
        self::bootKernel();
        self::getContainer()->set(SiteLanguages::class, new SiteLanguages(['de']));
        self::getContainer()->set(Clock::class, $clock);
        $clock->advance(2 * 86400);
        self::getContainer()->get(PromoteScheduledPages::class)();
        $this->assertHistory($page, 0);
        $this->assertHistory($live, 2);
    }

    public function testRemovingADraftTranslationReleasesItsContent(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $page = $this->create($client, 'removed-language');
        $this->publish($client, $page['id'], 'en');
        self::assertSame(200, $this->transition($client, $page['id'], 'en', 'draft', 1)->getStatusCode());
        $body = $this->change($client->request('GET', '/api/admin/pages/' . $page['id'])->toArray());
        $body['translations'] = array_values(array_filter($body['translations'], static fn (array $row): bool => 'en' !== $row['locale']));
        self::assertSame(200, $this->save($client, $page['id'], $body)->getStatusCode());
        $clock->advance(31 * 86400);
        self::getContainer()->get(PromoteScheduledPages::class)();
        $this->assertHistory($page, 0);
    }

    public function testImplicitDraftProtectsSharedHistoryUntilItsTranslationIsRemoved(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $first = $this->create($client, 'draft-owner');
        $this->publish($client, $first['id'], 'en');
        $second = $this->create($client, 'draft-use', $first['contents'][0]['contentId']);
        $this->discard($client, $first['id'], 1);
        $clock->advance(31 * 86400);
        $worker = self::getContainer()->get(PromoteScheduledPages::class);
        $worker();
        $db = self::getContainer()->get(Connection::class);
        self::assertSame(2, (int) $db->fetchOne("SELECT COUNT(*) FROM content_snapshot WHERE content_id = ? AND locale = 'en'", [$first['contents'][0]['contentId']]));

        // The original session expired while the scheduler clock advanced.
        self::signInAs($client, self::staff(uniqid('draft-', true) . '@example.invalid', profiles: [Profile::Editorial]));
        $body = $this->change($second);
        $body['translations'] = array_values(array_filter($body['translations'], static fn (array $row): bool => 'en' !== $row['locale']));
        self::assertSame(200, $this->save($client, $second['id'], $body)->getStatusCode());
        $worker();
        $this->assertHistory($first, 0);
    }

    public function testEmptyPurgeDoesNotTakeTheRouteLease(): void
    {
        $this->editor();
        $services = self::getContainer();
        $structure = $this->createMock(\App\Core\Site\Application\StructureEntries::class);
        $structure->expects(self::never())->method('withRouteScope');
        $retention = new \App\Core\Content\Infrastructure\Persistence\SnapshotRetention(
            $services->get(Connection::class),
            new MutableClock(),
            $services->get(\App\Core\Content\Application\ContentModel::class),
            $structure,
            $services->get(\App\Core\Shared\Application\Transaction::class)
        );
        $retention->purgeDiscarded();
    }

    public function testSchedulerKeepsDiscardedSnapshotsInTrash(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $page = $this->create($client, 'trash-history');
        $this->publish($client, $page['id'], 'en');
        $this->discard($client, $page['id'], 1);
        $db = self::getContainer()->get(Connection::class);
        $db->executeStatement('UPDATE page SET trashed = TRUE WHERE id = ?', [$page['id']]);
        $db->executeStatement('UPDATE content SET trashed = TRUE WHERE id = ?', [$page['contents'][0]['contentId']]);
        $clock->advance(31 * 86400);
        self::getContainer()->get(PromoteScheduledPages::class)();
        $this->assertHistory($page, 2);
    }

    public function testSchedulerRemovesOnlyOneBatchPerTable(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $page = $this->create($client, 'batch-history');
        $this->publish($client, $page['id'], 'en');
        $this->publish($client, $page['id'], 'de');
        $this->discard($client, $page['id'], 1);
        $db = self::getContainer()->get(Connection::class);
        $owners = ['page' => $page['id'], 'content' => $page['contents'][0]['contentId']];
        $drafts = self::getContainer()->get(\App\Core\Content\Infrastructure\Persistence\PublicationDrafts::class);

        for ($i = 0; $i < 100; ++$i) {
            $drafts->pageSnapshot($owners['page'], 'en', 'published', ['teaserMediaId' => null], [], null);
            $drafts->contentSnapshot($owners['content'], 'en', 'published', [], null);
        }

        $clock->advance(31 * 86400);
        $worker = self::getContainer()->get(PromoteScheduledPages::class);
        $worker();
        $this->assertHistory($page, 2);
        $worker();
        $this->assertHistory($page, 0);

        foreach ($owners as $kind => $id) {
            self::assertSame(2, (int) $db->fetchOne("SELECT COUNT(*) FROM {$kind}_snapshot WHERE {$kind}_id = ? AND locale = 'de'", [$id]));
        }
    }

    public function testPublicationAuditWaitsForOutermostCommit(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'rollback-publication');
        $scope = self::getContainer()->get(\App\Core\Content\Infrastructure\Persistence\PageWriteScope::class);
        $publication = self::getContainer()->get(\App\Core\Content\Infrastructure\Persistence\DbalPagePublication::class);
        $db = self::getContainer()->get(Connection::class);
        $before = $this->snapshots($db);
        $rollback = new \RuntimeException('Roll back the outer tree transaction.');

        try {
            $scope->run('nav:main', function () use ($publication, $page, $rollback, $db, $before): never {
                $publication->loadLanguage($page['id'], 'en', 'published', null);
                self::assertNotSame($before, $this->snapshots($db));
                self::assertSame([], $this->events('content_language_state'));

                throw $rollback;
            });
        } catch (\RuntimeException $error) {
            self::assertSame($rollback, $error);
        }

        self::assertSame($before, $this->snapshots($db));
        self::assertSame([], $this->events('content_language_state'));
    }

    public function testStateAuditOmitsFieldsAndRejectsStaleWrites(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'private-canary');
        $this->publish($client, $page['id'], 'en');
        $events = $this->events('content_language_state');
        self::assertCount(1, $events);
        self::assertNotEmpty($events[0]['actorId']);
        self::assertSame(['event' => 'content_language_state', 'result' => 'success', 'actorId' => $events[0]['actorId'],
            'contentId'           => $page['id'], 'locale' => 'en', 'from' => 'draft', 'to' => 'published'], $events[0]);
        self::assertSame(409, $this->transition($client, $page['id'], 'en', 'draft', 0)->getStatusCode());
        self::assertSame([], $this->events('content_language_state'));
        $current = $client->request('GET', '/api/admin/pages/' . $page['id'])->toArray();
        $withdraw = $client->request('POST', '/api/admin/pages/bulk', ['headers' => ['Origin' => 'http://localhost'],
            'json'                                                               => ['action' => 'withdraw', 'items' => [['id' => $page['id'], 'publicationRevision' => $current['publicationRevision'], 'version' => $current['version']]]]]);
        self::assertTrue($withdraw->toArray()['items'][0]['changed']);
        self::assertSame([[...$events[0], 'from' => 'published', 'to' => 'draft']], $this->events('content_language_state'));
    }

    public function testSharedPublicationIsAtomicPerLanguageAndNeverPublishesWorkingCopiesDuringSave(): void
    {
        $client = $this->editor();
        $first = $this->create($client, 'publication-one');
        $content = $first['contents'][0]['contentId'];
        $second = $this->create($client, 'publication-two', $content);

        foreach (['en', 'de'] as $locale) {
            $this->publish($client, $first['id'], $locale);
            $this->publish($client, $second['id'], $locale);
        }
        $before = $client->request('GET', '/api/pages/en/publication-one')->toArray();
        self::assertStringContainsString('Original English', json_encode($before, JSON_THROW_ON_ERROR));
        $page = $client->request('GET', '/api/admin/pages/' . $first['id'])->toArray();
        $detail = $client->request('GET', '/api/admin/contents/' . $content)->toArray();
        $blocks = $detail['blocks'];
        $blocks[0]['translations']['en']['body'] = 'Published new English';
        $blocks[0]['translations']['de']['body'] = 'Published new German';
        $blocks[0]['translations']['fr']['body'] = 'Still private French';
        $body = $this->change($page);
        $body['contents'] = [['contentId' => $content, 'version' => $detail['version'], 'name' => 'canary-private-content-name', 'blocks' => $blocks]];
        $saved = $this->save($client, $first['id'], $body);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertSame($before, $client->request('GET', '/api/pages/en/publication-one')->toArray());
        $check = $client->request('GET', '/api/admin/pages/' . $first['id'] . '/publication-check?locale=en')->toArray();
        self::assertSame($saved->toArray()['version'], $check['pageVersion']);
        self::assertSame($second['id'], $check['sharedContents'][0]['pages'][0]['pageId']);
        self::assertSame(['de', 'en'], $check['sharedContents'][0]['pages'][0]['publishedLanguages']);
        $this->publish($client, $first['id'], 'en', $check);

        foreach (['publication-one', 'publication-two'] as $slug) {
            $public = json_encode($client->request('GET', '/api/pages/en/' . $slug)->toArray(), JSON_THROW_ON_ERROR);
            self::assertStringContainsString('Published new English', $public);
            self::assertStringNotContainsString('canary-private-content-name', $public);
            self::assertStringContainsString('Original German', json_encode($client->request('GET', '/api/pages/de/' . $slug)->toArray(), JSON_THROW_ON_ERROR));
            self::assertSame(404, $client->request('GET', '/api/pages/fr/' . $slug)->getStatusCode());
        }
        self::assertSame($client->request('GET', '/api/pages/en/publication-one')->toArray(), $client->request('GET', '/api/pages/en/publication-one?page=2')->toArray());
        $sitemap = $client->request('GET', '/sitemap.xml')->getContent();
        self::assertStringContainsString('/en/publication-one', $sitemap);
        self::assertStringContainsString('/de/publication-one', $sitemap);
        self::assertStringNotContainsString('/fr/publication-one', $sitemap);
        $this->publish($client, $first['id'], 'fr');
        self::assertStringContainsString('/fr/publication-one', $client->request('GET', '/sitemap.xml')->getContent());
        self::assertStringContainsString('Still private French', json_encode($client->request('GET', '/api/pages/fr/publication-one')->toArray(), JSON_THROW_ON_ERROR));
    }

    public function testWarningsFollowTheLivePlacementWhenAnotherPageDetachedTheContentOnlyInItsDraft(): void
    {
        $client = $this->editor();
        $db = self::getContainer()->get(Connection::class);
        $home = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', '']);
        $reference = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', 'references']);
        $shared = (string) $db->fetchOne('SELECT content_id FROM page_content WHERE page_id = ? AND position = 1', [$home]);
        $replacement = $this->create($client, 'draft-replacement');
        $page = $client->request('GET', '/api/admin/pages/' . $reference)->toArray();
        $change = $this->change($page);
        $change['contents'] = [['contentId' => $replacement['contents'][0]['contentId']]];
        self::assertSame(200, $this->save($client, $reference, $change)->getStatusCode());
        $summary = $client->request('GET', '/api/admin/contents/' . $shared)->toArray();
        self::assertSame(2, $summary['usedOnCount']);
        self::assertContains($reference, array_column($summary['usedOn'], 'pageId'));
        $block = (string) $db->fetchOne('SELECT block_id FROM content_block WHERE content_id = ?', [$shared]);
        $db->update('content_block_text', ['fields' => '{"body":"Live update after draft detach"}'], ['block_id' => $block, 'locale' => 'en']);
        $check = $client->request('GET', '/api/admin/pages/' . $home . '/publication-check?locale=en')->toArray();
        self::assertSame([$reference], array_column($check['sharedContents'][0]['pages'], 'pageId'));
        $this->publish($client, $home, 'en', $check);
        self::assertStringContainsString('Live update after draft detach', json_encode($client->request('GET', '/api/pages/en/references')->toArray(), JSON_THROW_ON_ERROR));
        $this->publish($client, $reference, 'en');
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM page_public_content WHERE page_id = ? AND locale = ? AND content_id = ?', [$reference, 'en', $shared]));
    }

    public function testOneBatchCheckRemainsValidAcrossItsOwnEnglishAndGermanPublications(): void
    {
        $client = $this->editor();
        $db = self::getContainer()->get(Connection::class);
        $id = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', '']);
        $content = (string) $db->fetchOne('SELECT content_id FROM page_content WHERE page_id = ? AND position = 1', [$id]);
        $block = (string) $db->fetchOne('SELECT block_id FROM content_block WHERE content_id = ?', [$content]);

        foreach (['en', 'de'] as $locale) {
            $db->update('content_block_text', ['fields' => json_encode(['body' => 'Batch publication ' . $locale], JSON_THROW_ON_ERROR)], ['block_id' => $block, 'locale' => $locale]);
        }
        $states = array_column($client->request('GET', '/api/admin/pages/' . $id . '/languages')->toArray()['languages'], null, 'locale');
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check')->toArray();
        self::assertSame(['en', 'de'], array_keys($check['checkRevisions']));
        $versions = $db->fetchAllAssociative('SELECT id,version FROM content ORDER BY id');
        $pageVersion = $db->fetchOne('SELECT version FROM page WHERE id = ?', [$id]);

        foreach (['en', 'de'] as $locale) {
            $published = $this->transition($client, $id, $locale, 'published', $states[$locale]['version'], $check['checkRevisions'][$locale]);
            self::assertSame(200, $published->getStatusCode(), $published->getContent(false));
            self::assertStringContainsString('Batch publication ' . $locale, json_encode($client->request('GET', '/api/pages/' . $locale . '/')->toArray(), JSON_THROW_ON_ERROR));
        }
        self::assertSame($versions, $db->fetchAllAssociative('SELECT id,version FROM content ORDER BY id'));
        self::assertSame($pageVersion, $db->fetchOne('SELECT version FROM page WHERE id = ?', [$id]));
    }

    public function testPublicationFingerprintRejectsChangedDraftAndNewPublishedSharedUsageWithoutSideEffects(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'checked-one');
        $content = $page['contents'][0]['contentId'];
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        $db = self::getContainer()->get(Connection::class);
        $before = $this->snapshots($db);
        $db->executeStatement('UPDATE content SET version = version + 1 WHERE id = ?', [$content]);
        $response = $this->transition($client, $page['id'], 'en', 'published', 0, $check['checkRevisions']['en']);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('version_conflict', $response->toArray(false)['code']);
        self::assertSame($before, $this->snapshots($db));
        $second = $this->create($client, 'checked-two', $content);
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        $this->publish($client, $second['id'], 'en');
        $before = $this->snapshots($db);
        $response = $this->transition($client, $page['id'], 'en', 'published', 0, $check['checkRevisions']['en']);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame($before, $this->snapshots($db));
        self::assertSame(404, $client->request('GET', '/api/pages/en/checked-one')->getStatusCode());
    }

    /** @return iterable<string, array{string}> */
    public static function retainedReleaseStates(): iterable
    {
        yield 'scheduled' => ['scheduled'];

        yield 'published' => ['published'];
    }

    #[DataProvider('retainedReleaseStates')]
    public function testEditorialSchedulingCannotReplaceARetainedRelease(string $from): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'retained-release');
        $id = $page['id'];
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=en')->toArray();
        $extra = 'scheduled' === $from ? ['publishAt' => '2031-03-04T11:00:00Z'] : [];
        self::assertSame(200, $this->transition($client, $id, 'en', $from, 0, $check['checkRevisions']['en'], $extra)->getStatusCode());
        $db = self::getContainer()->get(Connection::class);
        $before = $db->fetchAssociative('SELECT * FROM page_language_state WHERE page_id = ? AND locale = ?', [$id, 'en']);
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=en')->toArray();
        $response = $this->transition($client, $id, 'en', 'scheduled', 1, $check['checkRevisions']['en'], ['publishAt' => '2031-03-05T11:00:00Z']);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame('transition_not_allowed', $response->toArray(false)['violations'][0]['code']);
        self::assertSame($before, $db->fetchAssociative('SELECT * FROM page_language_state WHERE page_id = ? AND locale = ?', [$id, 'en']));
    }

    public function testAllLanguageStatesExposeBlockersAndSchedulingPromotesOnlyTheSelectedLanguage(): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'scheduled-page');
        $id = $page['id'];
        $languages = $client->request('GET', '/api/admin/pages/' . $id . '/languages')->toArray()['languages'];
        self::assertCount(7, $languages);
        $italian = array_find($languages, static fn (array $row): bool => 'it' === $row['locale']);
        self::assertSame('absent', $italian['state']);
        self::assertSame([['code' => 'needs_content']], $italian['blocked']);
        $notPlanned = $this->transition($client, $id, 'it', 'not_planned', 0);
        self::assertSame(200, $notPlanned->getStatusCode());
        $absent = $this->transition($client, $id, 'it', 'absent', 1);
        self::assertSame(200, $absent->getStatusCode());
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=de')->toArray();
        $scheduled = $this->transition($client, $id, 'de', 'scheduled', 0, $check['checkRevisions']['de'], ['publishAt' => '2031-03-04T11:00:00Z']);
        self::assertSame(200, $scheduled->getStatusCode(), $scheduled->getContent(false));
        self::assertSame(404, $client->request('GET', '/api/pages/de/scheduled-page')->getStatusCode());
        $db = self::getContainer()->get(Connection::class);
        // #3055: an hour late, and the list and the editor say so until the schedule runs.
        $overdue = static fn (): array => array_map(static fn (array $languages): array => array_keys(array_column($languages, 'overdue', 'locale'), true, true), [
            array_column($client->request('GET', '/api/admin/pages?pageSize=100')->toArray()['items'], 'languages', 'id')[$id],
            $client->request('GET', '/api/admin/pages/' . $id . '/languages')->toArray()['languages'],
        ]);
        self::assertSame([[], []], $overdue());
        $db->executeStatement('UPDATE page_language_state SET publish_at = ? WHERE page_id = ? AND locale = ?', ['2031-03-04 09:00:00', $id, 'de']);
        self::assertSame([['de'], ['de']], $overdue());
        self::assertSame(1, self::getContainer()->get(PagePublication::class)->promoteDue());
        self::assertSame(0, self::getContainer()->get(PagePublication::class)->promoteDue());
        self::assertSame([[], []], $overdue());
        self::assertSame(200, $client->request('GET', '/api/pages/de/scheduled-page')->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/en/scheduled-page')->getStatusCode());
        $withdrawn = $this->transition($client, $id, 'de', 'draft', 2);
        self::assertSame(200, $withdrawn->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/de/scheduled-page')->getStatusCode());
    }

    public function testPublicationRoutesOriginAndWithdrawalEnforceNeutralPermissionsWithoutLeakingDrafts(): void
    {
        $all = ['admin.access', 'page.read', 'page.write', 'page.publish', 'page.language.manage', 'content.read', 'content.write'];
        $actions = $all;
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array {return $actions; });
        $client = $this->editor($catalog);
        $db = self::getContainer()->get(Connection::class);
        $id = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', 'references']);
        $page = $client->request('GET', '/api/admin/pages/' . $id)->toArray();
        $before = $this->rows($db);
        $actions = array_values(array_diff($all, ['page.publish']));
        $withdraw = $this->change($page);
        $withdraw['translations'] = array_values(array_filter($withdraw['translations'], static fn (array $row): bool => 'de' !== $row['locale']));
        $withdraw['confirmPaths'] = true;
        self::assertSame(403, $this->save($client, $id, $withdraw)->getStatusCode());
        self::assertSame($before, $this->rows($db));
        self::assertSame(403, $this->save($client, $id, [...$this->change($page), 'visibleUntil' => '2030-01-01T00:00:00Z', 'confirmPaths' => true])->getStatusCode());
        self::assertSame($before, $this->rows($db));
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=en')->toArray();
        $state = array_find($page['languages'], static fn (array $row): bool => 'en' === $row['locale']);
        $denied = $this->transition($client, $id, 'en', 'published', $state['version'], $check['checkRevisions']['en']);
        self::assertSame(403, $denied->getStatusCode());
        self::assertArrayNotHasKey('references', $denied->toArray(false));
        self::assertSame($before, $this->rows($db));
        $actions = $all;
        $foreign = $client->request('POST', '/api/admin/pages/' . $id . '/languages/en/state', ['headers' => ['Origin' => 'https://foreign.example.invalid'], 'json' => ['to' => 'draft', 'revision' => $state['version']]]);
        self::assertSame(403, $foreign->getStatusCode());
        self::assertSame($before, $this->rows($db));
        $actions = array_values(array_diff($all, ['page.publish']));
        $planned = $this->save($client, $id, [...$this->change($page), 'visibleFrom' => '2032-01-01T00:00:00Z', 'confirmPaths' => true]);
        self::assertSame(403, $planned->getStatusCode());
        self::assertSame($before, $this->rows($db));
        $draft = $this->create($client, 'unpublished-planning');
        $planning = $this->save($client, $draft['id'], [...$this->change($draft), 'visibleFrom' => '2032-01-01T00:00:00Z']);
        self::assertSame(200, $planning->getStatusCode(), $planning->getContent(false));
        $payload = ['locale' => 'en', 'ids' => [$id]];
        $denied = $client->request('POST', '/api/admin/pages/bulk/publication-check', ['headers' => ['Origin' => 'http://localhost'], 'json' => $payload]);
        self::assertSame(403, $denied->getStatusCode());
        self::assertArrayNotHasKey('items', $denied->toArray(false));
        $actions = ['admin.access'];

        foreach (['/languages', '/publication-check?locale=en'] as $suffix) {
            $response = $client->request('GET', '/api/admin/pages/' . $id . $suffix);
            self::assertSame(403, $response->getStatusCode());
            self::assertStringNotContainsString('References', $response->getContent(false));
            self::assertArrayNotHasKey('languages', $response->toArray(false));
            self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        }
        self::assertSame(403, $client->request('GET', '/api/admin/pages/choices')->getStatusCode());
        $actions = $all;
        $identifier = self::getContainer()->get(\Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface::class)->getToken()?->getUserIdentifier() ?? '';
        $limiter = self::getContainer()->get('limiter.publication_check')->create(hash('sha256', 'page-publication:' . $identifier));
        $limiter->reset();
        $limiter->consume(29);
        $before = $this->rows($db);

        try {
            $selection = ['ids' => [$id, $draft['id']], 'locale' => 'en'];
            $preflight = $client->request('POST', '/api/admin/pages/bulk/publication-check', ['headers' => ['Origin' => 'http://localhost'], 'json' => $selection]);
            self::assertSame(200, $preflight->getStatusCode());
            self::assertCount(2, $preflight->toArray()['items']);
            $limited = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=en');
            self::assertSame(429, $limited->getStatusCode());
            self::assertArrayHasKey('retry-after', $limited->getHeaders(false));
            self::assertArrayNotHasKey('references', $limited->toArray(false));
            self::assertSame(429, $this->transition($client, $id, 'en', 'published', $state['version'], $check['checkRevisions']['en'])->getStatusCode());
            self::assertSame($before, $this->rows($db));
        } finally {
            $limiter->reset();
        }

    }

    /** @return iterable<string,array{string,string}> */
    public static function savePublicationGuardCases(): iterable
    {
        yield 'published visible from cannot become future planning' => ['published', 'visibleFrom'];

        yield 'published visible until remains protected' => ['published', 'visibleUntil'];

        yield 'scheduled visible from remains protected' => ['scheduled', 'visibleFrom'];

        yield 'scheduled visible until remains protected' => ['scheduled', 'visibleUntil'];

        yield 'hidden published address remains protected' => ['published', 'address'];

        yield 'scheduled address remains protected' => ['scheduled', 'address'];

        yield 'published translation cannot be removed' => ['published', 'remove'];

        yield 'scheduled translation cannot be removed' => ['scheduled', 'remove'];
    }

    #[DataProvider('savePublicationGuardCases')]
    public function testSaveProtectsPublishedAndScheduledLanguagesWithoutThePublishRight(string $state, string $change): void
    {
        $all = ['admin.access', 'page.read', 'page.write', 'page.publish', 'page.language.manage', 'content.read', 'content.write'];
        $actions = $all;
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor($catalog);
        $page = $this->create($client, 'save-publication-guard');

        if ('published' === $state) {
            $this->publish($client, $page['id'], 'en');
        } else {
            $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
            self::assertSame(200, $this->transition($client, $page['id'], 'en', 'scheduled', 0, $check['checkRevisions']['en'], ['publishAt' => '2031-03-04T11:00:00Z'])->getStatusCode());
        }
        $page = $client->request('GET', '/api/admin/pages/' . $page['id'])->toArray();

        if ('address' === $change && 'published' === $state) {
            $hidden = $this->save($client, $page['id'], [...$this->change($page), 'visibleFrom' => '2032-01-01T00:00:00Z', 'confirmPaths' => true]);
            self::assertSame(200, $hidden->getStatusCode(), $hidden->getContent(false));
            $page = $hidden->toArray();
            self::assertSame(404, $client->request('GET', '/api/pages/en/save-publication-guard')->getStatusCode());
        }
        $body = $this->change($page);
        $body['confirmPaths'] = true;

        if (in_array($change, ['visibleFrom', 'visibleUntil'], true)) {
            $body[$change] = '2032-01-01T00:00:00Z';
        } elseif ('address' === $change) {
            foreach ($body['translations'] as &$translation) {
                if ('en' === $translation['locale']) {
                    $translation['slug'] = 'must-not-move-hidden-publication';
                }
            }
            unset($translation);
        } else {
            $body['translations'] = array_values(array_filter($body['translations'], static fn (array $row): bool => 'en' !== $row['locale']));
        }
        $actions = array_values(array_diff($all, ['page.publish']));
        $db = self::getContainer()->get(Connection::class);
        $before = $this->rows($db);
        $denied = $this->save($client, $page['id'], $body);
        self::assertSame(403, $denied->getStatusCode());
        self::assertArrayNotHasKey('translations', $denied->toArray(false));
        self::assertSame($before, $this->rows($db));

        if ('remove' === $change) {
            $actions = $all;
            $refused = $this->save($client, $page['id'], $body);
            self::assertSame(422, $refused->getStatusCode());
            $violation = $refused->toArray(false)['violations'][0];
            self::assertSame('translations', $violation['field']);
            self::assertSame('language_in_use', $violation['code']);
            self::assertSame($before, $this->rows($db));
            self::assertSame('published' === $state ? 200 : 404, $client->request('GET', '/api/pages/en/save-publication-guard')->getStatusCode());
        }
    }

    /** A picture that lost its description after the schedule, as before an update (#2598), stops the publication. */
    public function testAScheduledPageWithAPictureWithoutADescriptionGoesBackToDraft(): void
    {
        $client = $this->editor();
        $asset = $this->readyImage(['en' => 'Teaser']);
        $unused = $this->readyImage([]);
        $page = $this->create($client, 'undescribed-teaser');
        $body = $this->change($page);
        $body['teaserMediaId'] = $asset->id;
        self::assertSame(200, $this->save($client, $page['id'], $body)->getStatusCode());
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        $scheduled = $this->transition($client, $page['id'], 'en', 'scheduled', 0, $check['checkRevisions']['en'], ['publishAt' => '2031-03-04T11:00:00Z', 'releaseMedia' => [['id' => $asset->id, 'version' => $check['references'][0]['version']]]]);
        self::assertSame(200, $scheduled->getStatusCode(), $scheduled->getContent(false));
        $db = self::getContainer()->get(Connection::class);
        $db->update('media_asset', ['alt' => '{"en":""}'], ['id' => $asset->id]);

        // The query of docs/media.md names the page for the one, and lists the other without an entry.
        $found = UpgradeQueries::picturesWithoutDescription($db);
        self::assertSame([$page['id']], array_values(array_unique($found[$asset->id] ?? [])));
        self::assertSame([], $found[$unused->id] ?? null);

        $db->executeStatement('UPDATE page_language_state SET publish_at = ? WHERE page_id = ? AND locale = ?', ['2031-03-04 09:00:00', $page['id'], 'en']);
        self::getContainer()->get('doctrine')->getManager()->clear();
        self::assertSame(0, self::getContainer()->get(PagePublication::class)->promoteDue());
        $state = $db->fetchAssociative('SELECT state, publish_failure FROM page_language_state WHERE page_id = ? AND locale = ?', [$page['id'], 'en']);
        self::assertSame('draft', $state['state'] ?? null);
        self::assertNotNull($state['publish_failure'] ?? null);
        self::assertNull($db->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$asset->id]));
        self::assertSame(404, $client->request('GET', '/api/pages/en/undescribed-teaser')->getStatusCode());
    }

    /** A link to a document that is not released holds back no publication: the page shows the words alone (#2598). */
    public function testAPageLinkingAnUnreleasedDocumentIsPublishedWithTheWordsAlone(): void
    {
        $client = $this->editor();
        $document = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'private'), 'document');
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist($document);
        $entities->flush();
        $page = $this->create($client, 'linking-private');
        self::getContainer()->get(Connection::class)->executeStatement('UPDATE content_block_text SET fields = ? WHERE locale = ?', [json_encode(['body' => 'Ask for [the draft](media:' . $document->id . ').'], \JSON_THROW_ON_ERROR), 'en']);
        $this->publish($client, $page['id'], 'en');
        $public = $client->request('GET', '/api/pages/en/linking-private')->getContent();
        self::assertStringContainsString('Ask for the draft.', $public);
        self::assertStringNotContainsString($document->id, $public);
    }

    public function testUnpromotableDueRowsLeaveTheBoundedQueueAndCannotStarveTheNextPage(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $page = $this->create($client, 'after-orphaned-schedules');
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        self::assertSame(200, $this->transition($client, $page['id'], 'en', 'scheduled', 0, $check['checkRevisions']['en'], ['publishAt' => '2031-03-04T11:00:00Z'])->getStatusCode());
        $db = self::getContainer()->get(Connection::class);

        for ($i = 0; $i < 100; ++$i) {
            $db->insert('page_language_state', ['page_id' => Uuid::v7()->toRfc4122(), 'locale' => 'en', 'state' => 'scheduled', 'publish_at' => new \DateTimeImmutable('2031-03-04T10:30:00Z'), 'version' => 1], ['publish_at' => \Doctrine\DBAL\Types\Types::DATETIME_IMMUTABLE, 'version' => \Doctrine\DBAL\Types\Types::INTEGER]);
        }
        $before = $this->snapshots($db);
        $clock->advance(7200);
        $publication = self::getContainer()->get(PagePublication::class);
        self::assertSame(0, $publication->promoteDue());
        self::assertSame($before, $this->snapshots($db));
        self::assertSame(100, (int) $db->fetchOne('SELECT COUNT(*) FROM page_language_state WHERE state = ? AND publish_at IS NULL AND release_plan IS NULL AND publish_failure = ? AND version = ?', ['draft', 'publication_blocked', 2], [\Doctrine\DBAL\Types\Types::STRING, \Doctrine\DBAL\Types\Types::STRING, \Doctrine\DBAL\Types\Types::INTEGER]));
        self::assertSame(1, $publication->promoteDue());
        $promotions = array_filter($this->events('content_language_state'), static fn (array $event): bool => 'scheduler' === $event['actorId']);
        self::assertSame([$page['id']], array_column($promotions, 'contentId'));
        self::assertSame(0, $publication->promoteDue());
        self::assertSame(200, $client->request('GET', '/api/pages/en/after-orphaned-schedules')->getStatusCode());
    }

    public function testProjectBlockPreviewProjectsOnlyTheChosenLanguageAndRejectsUnsafeLinks(): void
    {
        $client = $this->editor();
        $block = [
            'type'         => 'x-demo', 'version' => 1,
            'shared'       => ['more' => 'https://example.org/more'],
            'translations' => ['en' => ['heading' => 'Preview heading'], 'de' => ['heading' => 'PRIVATE-DE']],
            'omittedIn'    => [],
        ];
        $preview = static fn (array $draft): ResponseInterface => $client->request('POST', '/api/admin/pages/preview', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['locale' => 'en', 'contents' => [['blocks' => [$draft]]]],
        ]);
        $response = $preview($block);
        $projected = $response->toArray()['contents'][0]['blocks'][0];
        self::assertSame('x-demo', $projected['type']);
        self::assertSame('Preview heading', $projected['fields']['heading']);
        self::assertStringNotContainsString('PRIVATE-DE', $response->getContent());
        $block['shared']['more'] = 'javascript:alert(1)';
        self::assertSame(422, $preview($block)->getStatusCode());
    }

    public function testBulkChecksAndPublishesSharedDraftsButRejectsAnInterveningPublication(): void
    {
        $client = $this->editor();
        $first = $this->create($client, 'bulk-first');
        $content = $first['contents'][0]['contentId'];
        $second = $this->create($client, 'bulk-second', $content);
        $third = $this->create($client, 'bulk-third', $content);
        $fourth = $this->create($client, 'bulk-fourth', $content);
        $ids = array_column([$first, $second, $third, $fourth], 'id');
        $headers = ['Origin' => 'http://localhost'];
        $check = static fn (array $ids): ResponseInterface => $client->request('POST', '/api/admin/pages/bulk/publication-check', ['headers' => $headers, 'json' => ['locale' => 'en', 'ids' => $ids]]);

        foreach ([[], [$ids[0], $ids[0]], ['invalid'], array_fill(0, 101, $ids[0])] as $bad) {
            self::assertSame(422, $check($bad)->getStatusCode());
        }
        $response = $check([...$ids, ...array_map(static fn (): string => Uuid::v7()->toRfc4122(), range(1, 96))]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertTrue('' !== $response->getHeaders()['cache-control'][0] && str_contains($response->getHeaders()['cache-control'][0], 'no-store'));
        $rows = $response->toArray()['items'];
        self::assertCount(100, $rows);
        self::assertSame('not_found', $rows[99]['reason']);
        $items = array_map(static fn (array $row): array => ['id' => $row['id'], 'locale' => 'en', 'version' => $row['check']['pageVersion'], 'revision' => $row['language']['version'], 'checkRevision' => $row['check']['checkRevisions']['en']], array_slice($rows, 0, 4));
        $publish = static fn (array $items): array => $client->request('POST', '/api/admin/pages/bulk', ['headers' => $headers, 'json' => ['action' => 'publish', 'items' => $items]])->toArray()['items'];
        self::assertSame([true, true, true], array_column($publish(array_slice($items, 0, 3)), 'changed'));
        self::assertSame(array_slice($ids, 0, 3), array_column($this->events('content_language_state'), 'contentId'));
        self::assertSame('version_conflict', $publish([$items[3]])[0]['reason']);
        self::assertSame(404, $client->request('GET', '/api/pages/en/bulk-fourth')->getStatusCode());
    }

    public function testBulkPublishRequiresExplicitCurrentImageApprovalAndBothPermissions(): void
    {
        $all = ['admin.access', 'page.read', 'page.write', 'page.publish', 'content.read', 'content.write', 'media.read', 'media.publish'];
        $actions = $all;
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array {return $actions; });
        $client = $this->editor($catalog);
        $asset = $this->readyImage(['en' => 'Bulk teaser']);
        $page = $this->create($client, 'bulk-teaser');
        $body = $this->change($page);
        $body['teaserMediaId'] = $asset->id;
        self::assertSame(200, $this->save($client, $page['id'], $body)->getStatusCode());
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        $item = ['id' => $page['id'], 'version' => $check['pageVersion'], 'locale' => 'en', 'revision' => 0, 'checkRevision' => $check['checkRevisions']['en']];
        $publish = static fn (array $row): array => $client->request('POST', '/api/admin/pages/bulk', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['action' => 'publish', 'items' => [$row]],
        ])->toArray()['items'][0];
        $db = self::getContainer()->get(Connection::class);
        $before = $this->rows($db);
        self::assertSame('publication_blocked', $publish($item)['reason']);
        $item['releaseMedia'] = [['id' => $asset->id, 'version' => $check['references'][0]['version']]];

        foreach (['page.publish', 'page.write', 'content.read', 'media.publish'] as $permission) {
            $actions = array_values(array_diff($all, [$permission]));
            self::assertSame('forbidden', $publish($item)['reason']);
        }
        $actions = array_values(array_diff($all, ['page.publish', 'media.publish']));
        self::assertSame('forbidden', $publish($item)['reason']);
        $actions = $all;
        $stale = $item;
        ++$stale['releaseMedia'][0]['version'];
        self::assertFalse($publish($stale)['changed']);
        self::assertSame($before, $this->rows($db));
        $item['releaseMedia'] = [$asset->id => $check['references'][0]['version']];
        $actions = array_values(array_diff($all, ['media.publish']));
        self::assertSame('forbidden', $publish($item)['reason']);
        self::assertSame($before, $this->rows($db));
        $actions = $all;
        self::assertTrue($publish($item)['changed']);
        self::assertNotNull($db->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$asset->id]));
    }

    public function testMediaInventoryAndReleaseAcrossContentsAreAtomicAndUseTheExistingVerifiedFiles(): void
    {
        $client = $this->editor();
        $asset = $this->readyImage(['en' => 'Image EN', 'de' => 'Bild DE']);
        $page = $this->create($client, 'released-page');
        $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        $blocks = $content['blocks'];
        $blocks[] = ['id' => Uuid::v7()->toRfc4122(), 'type' => 'image', 'version' => 1, 'shared' => ['media' => $asset->id], 'translations' => ['en' => ['caption' => 'Image caption']], 'omittedIn' => []];
        $body = $this->change($page);
        $body['contents'] = [['contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => $blocks]];
        $saved = $this->save($client, $page['id'], $body);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $id = $page['id'];
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=en')->toArray();
        self::assertSame($asset->id, $check['references'][0]['id']);
        self::assertSame('releasable', $check['references'][0]['state']);
        self::assertSame('en', $check['references'][0]['usedIn'][0]['locale']);
        $db = self::getContainer()->get(Connection::class);
        $before = $this->rows($db);
        $blocked = $this->transition($client, $id, 'en', 'published', 0, $check['checkRevisions']['en']);
        self::assertSame(409, $blocked->getStatusCode());
        self::assertSame('publication_blocked', $blocked->toArray(false)['code']);
        self::assertSame($before, $this->rows($db));
        $stale = $this->transition($client, $id, 'en', 'published', 0, $check['checkRevisions']['en'], ['releaseMedia' => [['id' => $asset->id, 'version' => 999]]]);
        self::assertSame(422, $stale->getStatusCode());
        self::assertSame($before, $this->rows($db));
        $published = $this->transition($client, $id, 'en', 'published', 0, $check['checkRevisions']['en'], ['releaseMedia' => [['id' => $asset->id, 'version' => $check['references'][0]['version']]]]);
        self::assertSame(200, $published->getStatusCode(), $published->getContent(false));
        self::assertNotNull($db->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$asset->id]));
        self::assertNull($db->fetchOne('SELECT public_name FROM media_asset WHERE id = ?', [$asset->id]), 'A publication that carries no name names nothing (#2596).');
        self::assertStringContainsString($asset->id, json_encode($client->request('GET', '/api/pages/en/released-page')->toArray(), JSON_THROW_ON_ERROR));
    }

    /** @return iterable<string,array{bool}> */
    public static function markdownLocations(): iterable
    {
        yield 'text-only block' => [false];

        yield 'Markdown item without schema media values' => [true];
    }

    #[DataProvider('markdownLocations')]
    public function testMarkdownOnlyMediaInventoryRequiresBothAuthorizedReleasesAndPreservesTheSnapshot(bool $item): void
    {
        $all = ['admin.access', 'page.read', 'page.write', 'page.publish', 'content.read', 'content.write', 'media.read', 'media.publish'];
        $actions = $all;
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array {return $actions; });
        $client = $this->editor($catalog);
        // These distinct assets are never used by an image/gallery/textImage field or another fixture.
        $light = $this->readyImage(['en' => 'Markdown light']);
        $dark = $this->readyImage(['en' => 'Private dark metadata']);
        $figure = ['id' => $light->id, 'darkId' => $dark->id, 'caption' => 'Markdown pair'];
        $source = "```bx-image\n" . json_encode($figure, JSON_THROW_ON_ERROR) . "\n```";
        $example = Uuid::v7()->toRfc4122();
        $source .= "\n\nPlain UUID: " . $example . "\n\n```json\n" . json_encode(['id' => $example], JSON_THROW_ON_ERROR) . "\n```";
        $slug = $item ? 'markdown-item-release' : 'markdown-text-release';
        $page = $this->create($client, $slug);
        $pageId = $page['id'];
        $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        $block = ['id' => Uuid::v7()->toRfc4122(), 'type' => $item ? 'x-demo' : 'text', 'version' => 1, 'shared' => [], 'omittedIn' => []];
        $texts = $item ? ['heading' => 'Markdown items', 'cards' => [['title' => 'Figure', 'body' => $source]]] : ['body' => $source];
        $block['translations'] = ['en' => $texts];
        $save = $this->change($page);
        $save['contents'] = [[
            'contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => [$block],
        ]];
        $saved = $this->save($client, $pageId, $save);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $check = $client->request('GET', '/api/admin/pages/' . $pageId . '/publication-check?locale=en')->toArray();
        $revision = $check['checkRevisions']['en'];
        self::assertSame([], $check['blocked']);
        self::assertEqualsCanonicalizing([$light->id, $dark->id], array_column($check['references'], 'id'));

        foreach ($check['references'] as $reference) {
            self::assertSame('releasable', $reference['state']);
            self::assertSame([['place' => 'block', 'locale' => 'en', 'contentId' => $content['id']]], $reference['usedIn']);
            $uses = $client->request('GET', '/api/admin/media/' . $reference['id'] . '/usages')->toArray()['items'];
            self::assertContains($pageId, array_column($uses, 'id'));
        }
        $db = self::getContainer()->get(Connection::class);
        $before = $this->rows($db);
        $release = array_map(static fn (array $row): array => ['id' => $row['id'], 'version' => $row['version']], $check['references']);

        foreach ([[], [$release[0]]] as $incomplete) {
            $refused = $this->transition($client, $pageId, 'en', 'published', 0, $revision, ['releaseMedia' => $incomplete]);
            self::assertSame(409, $refused->getStatusCode(), $refused->getContent(false));
            self::assertSame('publication_blocked', $refused->toArray(false)['code']);
            self::assertSame($before, $this->rows($db), 'Neither an asset nor a snapshot may be partially published.');
        }
        $actions = array_values(array_diff($all, ['media.publish']));
        $denied = $this->transition($client, $pageId, 'en', 'published', 0, $revision, ['releaseMedia' => $release]);
        self::assertSame(403, $denied->getStatusCode());
        self::assertSame($before, $this->rows($db));
        self::assertSame(404, $client->request('GET', '/api/pages/en/' . $slug)->getStatusCode());
        $actions = $all;
        $published = $this->transition($client, $pageId, 'en', 'published', 0, $revision, ['releaseMedia' => $release]);
        self::assertSame(200, $published->getStatusCode(), $published->getContent(false));
        $stored = $db->fetchOne('SELECT blocks FROM content_snapshot WHERE content_id = ? AND kind = ?', [$content['id'], 'published']);
        $snapshot = json_decode((string) $stored, true, 32, JSON_THROW_ON_ERROR);
        self::assertEquals($texts, $snapshot[0]['translations']['en']);
        $publishedTexts = $snapshot[0]['translations']['en'];
        self::assertSame($source, $item ? $publishedTexts['cards'][0]['body'] : $publishedTexts['body']);
        $public = $client->request('GET', '/api/pages/en/' . $slug)->toArray();
        $wire = json_encode($public, JSON_THROW_ON_ERROR);
        self::assertStringContainsString($light->id, $wire);
        self::assertStringContainsString($dark->id, $wire);
        self::assertStringNotContainsString('Private dark metadata', $wire);
        // With the working source removed, both assets must still be protected by the live snapshot.
        $db->update('content_block_text', ['fields' => '{}'], ['block_id' => $block['id'], 'locale' => 'en']);

        foreach ([$light->id, $dark->id] as $id) {
            self::assertNotNull($db->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$id]));
            $uses = $client->request('GET', '/api/admin/media/' . $id . '/usages')->toArray()['items'];
            self::assertContains($pageId, array_column($uses, 'id'));
        }
        self::assertSame($public, $client->request('GET', '/api/pages/en/' . $slug)->toArray());
    }

    public function testTheSchedulePublishesTheThenCurrentGermanDraftAndKeepsEnglishUnchanged(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $page = $this->create($client, 'latest-scheduled');
        $id = $page['id'];
        $this->publish($client, $id, 'en');
        $english = $client->request('GET', '/api/pages/en/latest-scheduled')->toArray();
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=de')->toArray();
        self::assertSame(200, $this->transition($client, $id, 'de', 'scheduled', 0, $check['checkRevisions']['de'], ['publishAt' => '2031-03-04T11:00:00Z'])->getStatusCode());
        $reuser = $this->create($client, 'later-shared-schedule', $page['contents'][0]['contentId']);
        $this->publish($client, $reuser['id'], 'de');
        $current = $client->request('GET', '/api/admin/pages/' . $id)->toArray();
        $content = $client->request('GET', '/api/admin/contents/' . $current['contents'][0]['contentId'])->toArray();
        $blocks = $content['blocks'];
        $blocks[0]['translations']['de']['body'] = 'German draft edited after scheduling';
        $save = $this->change($current);
        $save['contents'] = [['contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => $blocks]];
        self::assertSame(200, $this->save($client, $id, $save)->getStatusCode());
        $clock->advance(7200);
        self::assertSame(1, self::getContainer()->get(PagePublication::class)->promoteDue());
        self::assertStringContainsString('German draft edited after scheduling', json_encode($client->request('GET', '/api/pages/de/latest-scheduled')->toArray(), JSON_THROW_ON_ERROR));
        self::assertStringContainsString('German draft edited after scheduling', json_encode($client->request('GET', '/api/pages/de/later-shared-schedule')->toArray(), JSON_THROW_ON_ERROR));
        self::assertSame($english['contents'], $client->request('GET', '/api/pages/en/latest-scheduled')->toArray()['contents']);
        $languages = $client->request('GET', '/api/admin/pages/' . $id . '/languages')->toArray()['languages'];
        $german = array_find($languages, static fn (array $row): bool => 'de' === $row['locale']);
        self::assertSame('2031-03-04T11:00:00+00:00', $german['publishedAt']);
    }

    /** @return iterable<string,array{string}> */
    public static function emptyTranslations(): iterable
    {
        yield 'empty' => [''];

        yield 'whitespace' => [" \n\t "];
    }

    #[DataProvider('emptyTranslations')]
    public function testIncompleteTranslatedDraftsStaySavableButCannotBePublished(string $text): void
    {
        $client = $this->editor();
        $page = $this->create($client, 'empty-translated-draft');
        $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        $blocks = $content['blocks'];
        $blocks[0]['translations']['en']['body'] = $text;
        $save = $this->change($page);
        $save['contents'] = [['contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => $blocks]];
        $saved = $this->save($client, $page['id'], $save);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $state = array_find($saved->toArray()['languages'], static fn (array $row): bool => 'en' === $row['locale']);
        self::assertSame([['code' => 'needs_content']], $state['blocked']);
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        self::assertSame([['code' => 'needs_content']], $check['blocked']);
        $db = self::getContainer()->get(Connection::class);
        $before = $this->rows($db);
        $refused = $this->transition($client, $page['id'], 'en', 'published', 0, $check['checkRevisions']['en']);
        self::assertSame(409, $refused->getStatusCode());
        self::assertSame('publication_blocked', $refused->toArray(false)['code']);
        self::assertSame($before, $this->rows($db));
        self::assertSame(404, $client->request('GET', '/api/pages/en/empty-translated-draft')->getStatusCode());
    }

    /** @return iterable<string,array{string}> */
    public static function visualContents(): iterable
    {
        yield 'image without translated text' => ['image'];

        yield 'gallery with per-language alt' => ['gallery'];
    }

    #[DataProvider('visualContents')]
    public function testValidVisualContentsCountBeforeTheirMediaIsReleased(string $kind): void
    {
        $client = $this->editor();
        $one = $this->readyImage();
        $images = [$one];
        $block = ['id' => Uuid::v7()->toRfc4122(), 'type' => $kind, 'version' => 1, 'omittedIn' => []];

        if ('image' === $kind) {
            $block['shared'] = ['media' => $one->id];
            $block['translations'] = [];
        } else {
            $two = $this->readyImage();
            $images[] = $two;
            $block['shared'] = ['images' => [['media' => $one->id], ['media' => $two->id]]];
            $block['translations'] = ['en' => ['images' => [['alt' => 'First image'], ['alt' => 'Second image']]]];
        }
        $page = $this->create($client, 'visual-' . $kind);
        $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        $save = $this->change($page);
        $save['contents'] = [['contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => [$block]]];
        $saved = $this->save($client, $page['id'], $save);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        self::assertSame([], $check['blocked']);
        self::assertCount(count($images), $check['references']);
        $release = array_map(static fn (array $row): array => ['id' => $row['id'], 'version' => $row['version']], $check['references']);
        $published = $this->transition($client, $page['id'], 'en', 'published', 0, $check['checkRevisions']['en'], ['releaseMedia' => $release]);
        self::assertSame(200, $published->getStatusCode(), $published->getContent(false));
        $public = $client->request('GET', '/api/pages/en/visual-' . $kind)->toArray();
        self::assertSame($kind, $public['contents'][0]['blocks'][0]['type']);
        self::assertCount(1, $public['contents'][0]['blocks']);
    }

    public function testV4NavigationKeepsUnsafeLinksAndUnpublishedTargetsOutOfThePublicProjection(): void
    {
        $client = $this->editor();
        $private = $this->create($client, 'private-navigation-canary');
        $wire = json_encode($client->request('GET', '/api/navigation')->toArray(), JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES);
        self::assertStringContainsString('/en/references', $wire);
        self::assertStringNotContainsString($private['id'], $wire);
        self::assertStringNotContainsString('private-navigation-canary', $wire);
        $db = self::getContainer()->get(Connection::class);
        $reference = (string) $db->fetchOne('SELECT node_id FROM page p JOIN page_path r ON r.page_id = p.id WHERE r.locale = ? AND r.path = ?', ['en', 'references']);
        $db->update('navigation_entry', ['target_type' => 'link', 'target_value' => 'javascript:NAVIGATION-UNSAFE-CANARY'], ['id' => $reference]);
        $response = $client->request('GET', '/api/navigation');
        self::assertSame(200, $response->getStatusCode());
        self::assertStringNotContainsString('NAVIGATION-UNSAFE-CANARY', $response->getContent());
        self::assertStringContainsString('public', $response->getHeaders()['cache-control'][0]);
        self::assertArrayHasKey('etag', $response->getHeaders());
    }

    public function testDisabledBlogPausesScheduledPostAndItsProtectedImage(): void
    {
        $clock = new MutableClock();
        $schedulerClock = new class($clock) implements Clock {
            public int $readsUntilSwitch = 0;
            public ?ModuleGate $gate = null;

            public function __construct(private readonly Clock $clock)
            {
            }

            public function now(): \DateTimeImmutable
            {
                if ($this->readsUntilSwitch > 0 && 0 === --$this->readsUntilSwitch) {
                    $this->gate?->change(ModuleRegistry::BLOG, false, cascade: true);
                }

                return $this->clock->now();
            }
        };
        $client = $this->editor(clock: $schedulerClock);
        $image = $this->readyImage();
        $page = $this->create($client, 'paused-post');
        $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        $blocks = $content['blocks'];
        $blocks[] = ['id' => Uuid::v7()->toRfc4122(), 'type' => 'image', 'version' => 1, 'shared' => ['media' => $image->id], 'translations' => ['en' => ['caption' => 'Scheduled image']], 'omittedIn' => []];
        $save = $this->change($page);
        $save['contents'] = [['contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => $blocks]];
        self::assertSame(200, $this->save($client, $page['id'], $save)->getStatusCode());
        $db = self::getContainer()->get(Connection::class);
        $db->update('page', ['type' => 'post'], ['id' => $page['id']]);
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        $scheduled = $this->transition($client, $page['id'], 'en', 'scheduled', 0, $check['checkRevisions']['en'], ['publishAt' => '2031-03-04T11:00:00Z', 'releaseMedia' => [['id' => $image->id, 'version' => $check['references'][0]['version']]]]);
        self::assertSame(200, $scheduled->getStatusCode(), $scheduled->getContent(false));
        $client->getKernelBrowser()->getCookieJar()->clear();
        $url = '/media/' . $image->id . '/v1-' . $image->hash . '/8.webp';
        $state = static function () use ($db, $page): array {
            $row = $db->fetchAssociative('SELECT * FROM page_language_state WHERE page_id = ? AND locale = ?', [$page['id'], 'en']);
            self::assertIsArray($row);

            return $row;
        };
        $before = $state();
        self::assertSame('scheduled', $before['state']);
        $gate = self::getContainer()->get(ModuleGate::class);
        $gate->change(ModuleRegistry::BLOG, false, cascade: true);
        $clock->advance(7200);
        $task = self::getContainer()->get(PromoteScheduledPages::class);
        $count = $task();
        self::assertSame(404, $client->request('GET', $url)->getStatusCode());
        self::assertSame(0, $count);
        self::assertSame($before, $state());
        self::assertNull($db->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));

        $gate->change(ModuleRegistry::BLOG, true);
        // The first clock read sets the batch cutoff. The next checks the selected row under the write lock.
        $schedulerClock->gate = $gate;
        $schedulerClock->readsUntilSwitch = 2;
        self::assertSame(0, $task());
        self::assertFalse($gate->isActive(ModuleRegistry::BLOG));
        self::assertSame($before, $state());
        self::assertNull($db->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));
        self::assertSame(404, $client->request('GET', $url)->getStatusCode());

        $gate->change(ModuleRegistry::BLOG, true);
        self::assertSame(1, $task());
        self::assertSame('published', $state()['state']);
        self::assertSame(200, $client->request('GET', $url)->getStatusCode());
    }

    public function testScheduledMediaReleaseRechecksTheActorsMediaAuthorityBeforeAnyRelease(): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $mediaAllowed = true;
        $roles = self::createStub(PermissionRoles::class);
        $roles->method('forAction')->willReturn(['Editorial']);
        $roles->method('allowsAccount')->willReturnCallback(static function (string $actor, string $action) use (&$mediaAllowed): bool {
            return match ($action) {
                'media.publish' => $mediaAllowed,default => true
            };
        });
        self::getContainer()->set(PermissionRoles::class, $roles);
        $image = $this->readyImage();
        $page = $this->create($client, 'scheduled-media-authority');
        $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        $blocks = $content['blocks'];
        $blocks[] = ['id' => Uuid::v7()->toRfc4122(), 'type' => 'image', 'version' => 1, 'shared' => ['media' => $image->id], 'translations' => ['en' => ['caption' => 'Scheduled image']], 'omittedIn' => []];
        $save = $this->change($page);
        $save['contents'] = [['contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => $blocks]];
        self::assertSame(200, $this->save($client, $page['id'], $save)->getStatusCode());
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        $scheduled = $this->transition($client, $page['id'], 'en', 'scheduled', 0, $check['checkRevisions']['en'], ['publishAt' => '2031-03-04T11:00:00Z', 'releaseMedia' => [['id' => $image->id, 'version' => $check['references'][0]['version']]]]);
        self::assertSame(200, $scheduled->getStatusCode(), $scheduled->getContent(false));
        $db = self::getContainer()->get(Connection::class);
        $before = $this->snapshots($db);
        $asset = $db->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$image->id]);
        $mediaAllowed = false;
        $clock->advance(7200);
        self::assertSame(0, self::getContainer()->get(PagePublication::class)->promoteDue());
        self::assertSame($asset, $db->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$image->id]));
        self::assertSame($before, $this->snapshots($db));
        self::assertSame('release_not_permitted', $db->fetchOne('SELECT publish_failure FROM page_language_state WHERE page_id = ? AND locale = ?', [$page['id'], 'en']));
        self::assertSame(404, $client->request('GET', '/api/pages/en/scheduled-media-authority')->getStatusCode());
    }

    /**
     * A publication names an image only with the name its request carries, which is the one the dialog showed (#2596).
     * A schedule keeps that name in its plan and gives it when it runs: nothing is derived then, so a title changed in
     * between changes nothing, and a plan from before names existed leaves its images under the plain address. A post
     * of this model is a row of the same table and takes the same way.
     *
     * @return iterable<string, array{string, string, bool}>
     */
    public static function namedPublications(): iterable
    {
        yield 'a page, at once' => ['page', 'published', false];

        yield 'a page, scheduled' => ['page', 'scheduled', false];

        yield 'a page, scheduled before names existed' => ['page', 'scheduled', true];

        yield 'a post, scheduled' => ['post', 'scheduled', false];

        yield 'a post, scheduled before names existed' => ['post', 'scheduled', true];
    }

    #[DataProvider('namedPublications')]
    public function testAPublicationStoresOnlyTheNamesItsRequestCarriesAndAScheduleKeepsThemInItsPlan(string $type, string $to, bool $oldPlan): void
    {
        $clock = new MutableClock();
        $client = $this->editor(clock: $clock);
        $db = self::getContainer()->get(Connection::class);
        $shown = $this->readyImage();
        $unseen = $this->readyImage();
        $slug = 'named-' . $type . '-' . $to . ($oldPlan ? '-old' : '');
        $page = $this->create($client, $slug);
        $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        $blocks = $content['blocks'];

        foreach ([$shown, $unseen] as $image) {
            $blocks[] = ['id' => Uuid::v7()->toRfc4122(), 'type' => 'image', 'version' => 1, 'shared' => ['media' => $image->id], 'translations' => ['en' => ['caption' => 'An image']], 'omittedIn' => []];
        }
        $save = $this->change($page);
        $save['contents'] = [['contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => $blocks]];
        self::assertSame(200, $this->save($client, $page['id'], $save)->getStatusCode());

        if ('post' === $type) {
            $db->update('page', ['type' => 'post'], ['id' => $page['id']]);
        }
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        $references = array_column($check['references'], null, 'id');
        self::assertSame(['mountain', 'mountain'], [$references[$shown->id]['asset']['publicNameSuggestion'], $references[$unseen->id]['asset']['publicNameSuggestion']], 'The dialog shows the proposal.');
        $at = 'scheduled' === $to ? ['publishAt' => '2031-03-04T11:00:00Z'] : [];
        $items = static fn (mixed $name): array => [['id' => $shown->id, 'version' => $references[$shown->id]['version'], 'name' => $name], ['id' => $unseen->id, 'version' => $references[$unseen->id]['version']]];
        $before = $this->rows($db);

        // What the website masks, another form and another type are no name: the whole change is refused.
        foreach (['call-0211-7654321', 'A Mountain', '', null, 7] as $name) {
            $refused = $this->transition($client, $page['id'], 'en', $to, 0, $check['checkRevisions']['en'], [...$at, 'releaseMedia' => $items($name)]);
            self::assertSame(422, $refused->getStatusCode(), json_encode($name, JSON_THROW_ON_ERROR));
            self::assertSame(['releaseMedia', 'invalid'], [$refused->toArray(false)['violations'][0]['field'], $refused->toArray(false)['violations'][0]['code']]);
            self::assertSame($before, $this->rows($db));
        }
        // The dialog showed "mountain" for the first image and sends it; the second comes without a name.
        $changed = $this->transition($client, $page['id'], 'en', $to, 0, $check['checkRevisions']['en'], [...$at, 'releaseMedia' => $items('mountain')]);
        self::assertSame(200, $changed->getStatusCode(), $changed->getContent(false));

        if ('scheduled' === $to) {
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM media_asset WHERE id IN (?, ?) AND (released_profile IS NOT NULL OR public_name IS NOT NULL)', [$shown->id, $unseen->id]), 'A schedule releases and names nothing yet.');
            $plan = json_decode((string) $db->fetchOne('SELECT release_plan FROM page_language_state WHERE page_id = ? AND locale = ?', [$page['id'], 'en']), true, flags: JSON_THROW_ON_ERROR);
            self::assertSame([$shown->id => 'mountain'], $plan['names']);

            if ($oldPlan) {
                // As scheduled before the upgrade: the plan knows its images and its author, and no name.
                unset($plan['names']);
                $db->update('page_language_state', ['release_plan' => json_encode($plan, JSON_THROW_ON_ERROR)], ['page_id' => $page['id'], 'locale' => 'en']);
            }
            // Somebody edits the texts while the schedule waits: what was not shown at scheduling is no name.
            $db->executeStatement('UPDATE media_asset SET title = ? WHERE id IN (?, ?)', [json_encode(['en' => 'Renamed after scheduling canary'], JSON_THROW_ON_ERROR), $shown->id, $unseen->id]);
            $clock->advance(7200);
            self::assertSame(1, self::getContainer()->get(PagePublication::class)->promoteDue());
        }
        self::assertSame('published', $db->fetchOne('SELECT state FROM page_language_state WHERE page_id = ? AND locale = ?', [$page['id'], 'en']));
        self::assertEquals([$shown->id => $oldPlan ? null : 'mountain', $unseen->id => null], $db->fetchAllKeyValue('SELECT id, public_name FROM media_asset WHERE released_profile IS NOT NULL AND id IN (?, ?)', [$shown->id, $unseen->id]));
        $public = self::getContainer()->get(\App\Core\Media\Application\MediaReferences::class)->publicImages([$shown->id, $unseen->id], 'en');
        self::assertStringEndsWith($oldPlan ? '/8.webp' : '/mountain-8.webp', $public[$shown->id]['variants'][0]['url']);
        self::assertMatchesRegularExpression('#/v1-[a-f0-9]{64}/8\.webp$#', $public[$unseen->id]['variants'][0]['url']);
        self::assertMatchesRegularExpression($oldPlan ? '#/v1-[a-f0-9]{64}/8\.webp$#' : '#/v1-[a-f0-9]{64}/mountain-8\.webp$#', $public[$shown->id]['variants'][0]['url']);
    }

    public function testScheduledPromotionRechecksTheSchedulingAccountAndLeavesSnapshotsUnchangedOnLostAuthority(): void
    {
        $client = $this->editor();
        $allowed = true;
        $roles = self::createStub(PermissionRoles::class);
        $roles->method('forAction')->willReturn(['Editorial']);
        $roles->method('allowsAccount')->willReturnCallback(static function () use (&$allowed): bool {return $allowed; });
        self::getContainer()->set(PermissionRoles::class, $roles);
        $page = $this->create($client, 'scheduled-authority');
        $check = $client->request('GET', '/api/admin/pages/' . $page['id'] . '/publication-check?locale=en')->toArray();
        self::assertSame(200, $this->transition($client, $page['id'], 'en', 'scheduled', 0, $check['checkRevisions']['en'], ['publishAt' => '2031-03-04T11:00:00Z'])->getStatusCode());
        $db = self::getContainer()->get(Connection::class);
        $before = $this->snapshots($db);
        $allowed = false;
        $db->executeStatement('UPDATE page_language_state SET publish_at = ? WHERE page_id = ? AND locale = ?', ['2031-03-04 09:00:00', $page['id'], 'en']);
        self::assertSame(0, self::getContainer()->get(PagePublication::class)->promoteDue());
        self::assertSame([['event' => 'content_publication_failed', 'contentId' => $page['id'], 'locale' => 'en', 'code' => 'release_not_permitted']], $this->events('content_publication_failed'));
        self::assertSame($before, $this->snapshots($db));
        $state = $db->fetchAssociative('SELECT state,publish_failure FROM page_language_state WHERE page_id = ? AND locale = ?', [$page['id'], 'en']);
        self::assertSame(['state' => 'draft', 'publish_failure' => 'release_not_permitted'], $state);
        self::assertSame(404, $client->request('GET', '/api/pages/en/scheduled-authority')->getStatusCode());
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    private function discard(Client $client, string $page, int $revision): void
    {
        self::assertSame(200, $this->transition($client, $page, 'en', 'draft', $revision)->getStatusCode());
        self::assertSame(200, $this->transition($client, $page, 'en', 'not_planned', $revision + 1)->getStatusCode());
    }

    /** @param array<string,mixed> $page */
    private function assertHistory(array $page, int $count): void
    {
        $db = self::getContainer()->get(Connection::class);

        foreach (['page' => $page['id'], 'content' => $page['contents'][0]['contentId']] as $kind => $id) {
            self::assertSame($count, (int) $db->fetchOne("SELECT COUNT(*) FROM {$kind}_snapshot WHERE {$kind}_id = ? AND locale = 'en'", [$id]), $kind);
        }
    }

    /** @return list<array<string,mixed>> */
    private function events(string $event): array
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(\Monolog\Handler\TestHandler::class, $handler);
        $events = [];

        foreach ($handler->getRecords() as $record) {
            if ('security' === $record->channel && $event === ($record->context['event'] ?? null)) {
                $events[] = $record->context;
            }
        }

        return $events;
    }

    /** @return list<list<array<string,mixed>>> */
    private function rows(Connection $db): array
    {
        $order = ['page' => 'id', 'page_translation' => 'page_id,locale', 'page_content' => 'page_id,content_id', 'page_snapshot' => 'id', 'page_language_state' => 'page_id,locale', 'page_public_content' => 'page_id,locale,content_id', 'content' => 'id', 'content_snapshot' => 'id', 'content_language_state' => 'content_id,locale', 'media_asset' => 'id'];

        return array_map(static fn (string $table, string $key): array => $db->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY ' . $key), array_keys($order), array_values($order));
    }

    /** @return list<array<string,mixed>> */
    private function snapshots(Connection $db): array
    {
        return $db->fetchAllAssociative('SELECT id FROM page_snapshot UNION ALL SELECT id FROM content_snapshot ORDER BY id');
    }
    private function editor(?PermissionCatalog $catalog = null, ?Clock $clock = null): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($clock instanceof Clock) {
            self::getContainer()->set(Clock::class, $clock);
        }
        self::getContainer()->get(DevelopmentPages::class)->load();

        if ($catalog instanceof PermissionCatalog) {
            self::getContainer()->set(PermissionCatalog::class, $catalog);
        }self::signInAs($client, self::staff(uniqid('n3-', true) . '@example.invalid', profiles: [Profile::Editorial]));

        return $client;
    }

    /** @return array<string,mixed> */
    private function create(Client $client, string $slug, ?string $content = null): array
    {
        $blocks = [['id' => Uuid::v7()->toRfc4122(), 'type' => 'text', 'version' => 1, 'shared' => [], 'translations' => ['en' => ['body' => 'Original English'], 'de' => ['body' => 'Original German'], 'fr' => ['body' => 'Original French']], 'omittedIn' => []]];
        $body = ['type' => 'page', 'entry' => ['root' => 'nav:main', 'parentId' => null, 'beforeId' => null], 'translations' => array_map(static fn (string $locale): array => ['locale' => $locale, 'title' => 'Publication ' . $slug, 'slug' => $slug, 'slugAutomatic' => false], ['en', 'de', 'fr']), 'contents' => [null === $content ? ['new' => ['name' => 'Publication content', 'type' => 'section', 'blocks' => $blocks]] : ['contentId' => $content]]];
        $response = $this->save($client, null, $body);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @param array<string,mixed>|null $check */
    private function publish(Client $client, string $id, string $locale, ?array $check = null): void
    {
        $check ??= $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=' . $locale)->toArray();
        $states = $client->request('GET', '/api/admin/pages/' . $id . '/languages')->toArray()['languages'];
        $state = array_find($states, static fn (array $row): bool => $row['locale'] === $locale);
        $response = $this->transition($client, $id, $locale, 'published', $state['version'], $check['checkRevisions'][$locale]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
    }

    /** @param array<string,mixed> $extra */
    private function transition(Client $client, string $id, string $locale, string $to, int $revision, ?string $check = null, array $extra = []): ResponseInterface
    {
        return $client->request('POST', '/api/admin/pages/' . $id . '/languages/' . $locale . '/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => $to, 'revision' => $revision, ...(null === $check ? [] : ['checkRevision' => $check]), ...$extra]]);
    }

    /** @param array<string,mixed> $page
     * @return array<string,mixed> */
    private function change(array $page): array
    {
        $translations = array_map(static function (array $row): array {
            unset($row['path'],$row['parentPath'],$row['formerPaths']);

            return $row;
        }, $page['translations']);

        return ['version' => $page['version'], 'translations' => $translations, 'teaserMediaId' => $page['teaserMediaId'], 'publishedAt' => $page['publishedAt'], 'visibleFrom' => $page['visibleFrom'], 'visibleUntil' => $page['visibleUntil'], 'contents' => array_map(static fn (array $row): array => ['contentId' => $row['contentId']], $page['contents'])];
    }

    /** @param array<string,mixed> $body */
    private function save(Client $client, ?string $id, array $body): ResponseInterface
    {
        return $client->request(null === $id ? 'POST' : 'PUT', '/api/admin/pages' . (null === $id ? '' : '/' . $id), ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
    }
}
