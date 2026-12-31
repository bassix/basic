<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\ChangeLanguageState;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BlogPermissions;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;

/**
 * #936 package 2 end to end (R-32-30 to R-32-37, AK-32-04, AK-32-05): the states of a page per language, the public
 * effects computed from `published` only, the canaries of R-32-66 and the read fallback that keeps a page without state
 * rows public after the deploy.
 */
#[Group('critical')]
final class ContentLanguageStatesApiTest extends ApiTestCase
{
    use StaffAccounts;

    private const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testTheRequiredJourneyAndTheDraftOverPublished(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client);
        $url = '/api/admin/content/' . $page['contentId'] . '/languages';

        $initial = $client->request('GET', $url)->toArray()['languages'];
        self::assertSame(self::LOCALES, array_column($initial, 'locale'));
        self::assertSame(['draft'], array_values(array_unique(array_column($initial, 'state'))), 'A page on the legacy model shows its derived states.');

        foreach (['en', 'de'] as $locale) {
            self::assertSame('published', $this->state($client, $page, $locale, 'published')['state']);
        }

        foreach (['pl', 'es', 'nl', 'it'] as $locale) {
            self::assertSame('not_planned', $this->state($client, $page, $locale, 'not_planned')['state']);
        }
        $states = array_column($client->request('GET', $url)->toArray()['languages'], 'state', 'locale');
        self::assertSame(['en' => 'published', 'de' => 'published', 'pl' => 'not_planned', 'fr' => 'draft', 'es' => 'not_planned', 'nl' => 'not_planned', 'it' => 'not_planned'], $states);

        $this->assertPublicLanguages($page, ['en', 'de']);

        // AK-32-05: a saved draft over a published language leaves the public page unchanged until publish.
        $this->rename($client, $page, 'en', 'Changed ' . $page['suffix']);
        self::assertSame('Title en ' . $page['suffix'], $client->request('GET', '/api/pages/en/' . $page['slugs']['en'])->toArray()['content']['title']);
        self::assertTrue(array_column($client->request('GET', $url)->toArray()['languages'], 'unpublishedChanges', 'locale')['en']);
        $this->state($client, $page, 'en', 'published');
        self::assertSame('Changed ' . $page['suffix'], $client->request('GET', '/api/pages/en/' . $page['slugs']['en'])->toArray()['content']['title']);
        self::assertFalse(array_column($client->request('GET', $url)->toArray()['languages'], 'unpublishedChanges', 'locale')['en']);

        // Publishing FR adds it everywhere the single function is used.
        $this->state($client, $page, 'fr', 'published');
        $this->assertPublicLanguages($page, ['en', 'de', 'fr']);
        $this->state($client, $page, 'fr', 'draft');
        $this->assertPublicLanguages($page, ['en', 'de']);
    }

    public function testSavedBlockEditsStayPrivateUntilTheStripPublishesTheVersionItRead(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client, ['en'], [
            ['type' => 'text', 'translations' => ['en' => ['body' => 'Published block']]],
        ]);
        $this->state($client, $page, 'en', 'published');
        $publicUrl = '/api/pages/en/' . $page['slugs']['en'];
        $publishedBlocks = $client->request('GET', $publicUrl)->toArray()['content']['blocks'];
        self::assertCount(1, $publishedBlocks);
        self::assertStringContainsString('Published block', $publishedBlocks[0]['fields']['body']['html']);

        $contentUrl = '/api/admin/blog/posts/' . $page['contentId'];
        $current = $client->request('GET', $contentUrl)->toArray();
        $blocks = [
            ['id' => $current['blocks'][0]['id'], 'type' => 'text', 'translations' => ['en' => ['body' => 'Edited draft block']]],
            ['type' => 'text', 'translations' => ['en' => ['body' => 'Added draft block']]],
        ];
        $saved = $client->request('PUT', $contentUrl, ['json' => [
            'status'       => $current['status'],
            'publishedAt'  => $current['publishedAt'],
            'version'      => $current['version'],
            'categoryIds'  => [],
            'translations' => $current['translations'],
            'blocks'       => $blocks,
        ]]);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertSame($publishedBlocks, $client->request('GET', $publicUrl)->toArray()['content']['blocks'], 'Saving neither replaces the published text block nor exposes the added block.');

        $languagesUrl = '/api/admin/content/' . $page['contentId'] . '/languages';
        $read = array_column($client->request('GET', $languagesUrl)->toArray()['languages'], null, 'locale')['en'];
        self::assertSame('published', $read['state']);
        self::assertTrue($read['unpublishedChanges']);
        $published = $client->request('POST', $languagesUrl . '/en/state', ['json' => ['to' => 'published', 'version' => $read['version']]]);
        self::assertSame(200, $published->getStatusCode(), $published->getContent(false));

        $publicBlocks = $client->request('GET', $publicUrl)->toArray()['content']['blocks'];
        self::assertCount(2, $publicBlocks);
        self::assertSame($publishedBlocks[0]['id'], $publicBlocks[0]['id']);
        self::assertStringContainsString('Edited draft block', $publicBlocks[0]['fields']['body']['html']);
        self::assertStringContainsString('Added draft block', $publicBlocks[1]['fields']['body']['html']);
        self::assertFalse(array_column($client->request('GET', $languagesUrl)->toArray()['languages'], 'unpublishedChanges', 'locale')['en']);
    }

    public function testSchedulingRejectsThePastAndPromotesTheDraftAsOfTheTime(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client);
        $this->state($client, $page, 'en', 'published');
        $url = '/api/admin/content/' . $page['contentId'] . '/languages/fr/state';

        $past = $client->request('POST', $url, ['json' => ['to' => 'scheduled', 'publishAt' => $this->at(-60)]]);
        self::assertSame(422, $past->getStatusCode());
        self::assertSame('not_in_future', $past->toArray(false)['violations'][0]['code'] ?? $past->getContent(false));
        self::assertSame(422, $client->request('POST', $url, ['json' => ['to' => 'published', 'publishAt' => $this->at(3600)]])->getStatusCode(), 'A time only goes with scheduled.');

        $when = $this->at(3600);
        $scheduled = $client->request('POST', $url, ['json' => ['to' => 'scheduled', 'publishAt' => $when]]);
        self::assertSame(200, $scheduled->getStatusCode(), $scheduled->getContent(false));
        self::assertSame(404, $client->request('GET', '/api/pages/fr/' . $page['slugs']['fr'])->getStatusCode(), 'Scheduled is not public.');

        // The draft changes after scheduling: the promotion publishes the draft as of the time, not of the scheduling.
        $this->rename($client, $page, 'fr', 'Later ' . $page['suffix']);
        self::assertSame(1, self::db()->executeStatement("UPDATE content_language_state SET publish_at = ? WHERE content_id = ? AND locale = 'fr'", [$this->at(-5, 'Y-m-d H:i:s'), $page['contentId']]));
        // #3055: five minutes are a restart of the schedule. After that the list and the editor say that nothing came.
        $overdue = static fn (): array => [
            array_column($client->request('GET', '/api/admin/content?pageSize=100')->toArray()['items'], 'overdue', 'id')[$page['contentId']],
            $client->request('GET', '/api/admin/content/' . $page['contentId'])->toArray()['overdue'],
            array_column($client->request('GET', '/api/admin/content/' . $page['contentId'] . '/languages')->toArray()['languages'], 'overdue', 'locale')['fr'],
        ];
        self::assertSame([false, false, false], $overdue());
        self::assertSame(1, self::db()->executeStatement("UPDATE content_language_state SET publish_at = ? WHERE content_id = ? AND locale = 'fr'", [$this->at(-600, 'Y-m-d H:i:s'), $page['contentId']]));
        self::assertSame([true, true, true], $overdue());
        $changer = self::getContainer()->get(ChangeLanguageState::class);
        self::assertSame(1, $changer->promoteDue());
        self::assertSame(0, $changer->promoteDue(), 'A second run finds nothing to do.');
        self::assertSame([false, false, false], $overdue());
        $before = (int) self::db()->fetchOne("SELECT COUNT(*) FROM content_snapshot WHERE content_id = ? AND locale = 'fr' AND kind = 'published'", [$page['contentId']]);
        self::assertSame(1, $before);
        $fr = $client->request('GET', '/api/pages/fr/' . $page['slugs']['fr']);
        self::assertSame(200, $fr->getStatusCode());
        self::assertSame('Later ' . $page['suffix'], $fr->toArray()['content']['title']);
        self::assertSame('published', array_column($client->request('GET', '/api/admin/content/' . $page['contentId'] . '/languages')->toArray()['languages'], 'state', 'locale')['fr']);
    }

    /** #3055: the date of a post that was planned and never came must not make it "published" in the list, its filters or its actions. */
    public function testOnlyAPublishedLanguageMakesAContentPublishedOnceItsDateHasCome(): void
    {
        $client = $this->admin();
        $alone = $this->createPage($client, ['en', 'fr']);
        $beside = $this->createPage($client, ['en', 'fr']);
        $this->state($client, $beside, 'en', 'published');

        foreach ([$alone, $beside] as $page) {
            $planned = $client->request('POST', '/api/admin/content/' . $page['contentId'] . '/languages/fr/state', ['json' => ['to' => 'scheduled', 'publishAt' => $this->at(3600)]]);
            self::assertSame(200, $planned->getStatusCode(), $planned->getContent(false));
        }
        $ids = [$alone['contentId'], $beside['contentId']];
        $filtered = static fn (string $status): array => array_values(array_intersect($ids, array_column($client->request('GET', '/api/admin/content?pageSize=100&status=' . $status)->toArray()['items'], 'id')));
        $states = static fn (string $id): array => [
            array_column($client->request('GET', '/api/admin/content?pageSize=100')->toArray()['items'], 'publicationState', 'id')[$id],
            $client->request('GET', '/api/admin/content/' . $id)->toArray()['publicationState'],
            $client->request('GET', '/api/admin/blog/posts/' . $id)->toArray()['publicationState'],
        ];
        $counts = static fn (): array => array_intersect_key($client->request('GET', '/api/admin/content-summary')->toArray()['pages'], ['published' => 1, 'scheduled' => 1]);
        $before = $counts();

        // The time passes, first by less than the five minutes a restart may take, then by more. Nothing publishes.
        foreach ([-5, -600] as $seconds) {
            self::db()->executeStatement("UPDATE content_language_state SET publish_at = ? WHERE state = 'scheduled'", [$this->at($seconds, 'Y-m-d H:i:s')]);
            self::db()->executeStatement('UPDATE blog_post SET published_at = ? WHERE id IN (?, ?)', [$this->at($seconds, 'Y-m-d H:i:s'), ...$ids]);
            self::getContainer()->get('doctrine')->getManager()->clear();
            self::assertSame([[$ids[0]], [$ids[1]]], [$filtered('scheduled'), $filtered('published')], $seconds . ' seconds');
            self::assertSame(array_fill(0, 3, 'scheduled'), $states($ids[0]));
            self::assertSame(array_fill(0, 3, 'published'), $states($ids[1]));
            self::assertSame($before, $counts(), 'The dashboard counts the same.');
        }

        self::getContainer()->get(ChangeLanguageState::class)->promoteDue();
        self::assertSame([[], $ids], [$filtered('scheduled'), $filtered('published')]);
    }

    public function testAPublishedSlugStaysReservedUntilTheRenameIsPublished(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client, ['en']);
        $this->state($client, $page, 'en', 'published');
        $old = $page['slugs']['en'];
        $this->save($client, $page, 'renamed-' . $page['suffix']);

        $other = $this->createPage($client, ['en']);
        self::assertSame(422, $this->save($client, $other, $old, false), 'The public slug is still reserved by the published snapshot.');
        self::assertSame(200, $this->save($client, $page, $old, false), 'A content never blocks its own published slug.');
        $this->save($client, $page, 'renamed-' . $page['suffix']);

        $this->state($client, $page, 'en', 'published');
        self::assertSame(200, $this->save($client, $other, $old, false), 'After the rename is published the old slug is free.');
    }

    public function testALegacyContentWithoutStateRowsReservesOnlyItsLiveSlug(): void
    {
        $client = $this->admin();
        $legacy = $this->createPage($client, ['en']);
        $other = $this->createPage($client, ['en']);
        // Without state rows only the live rows count, as before; a scheduled snapshot adds no reservation beyond the live row (dropped: it passed without the fix, #1175).
        self::assertSame(422, $this->save($client, $other, $legacy['slugs']['en'], false));
        $this->save($client, $legacy, 'legacy-renamed-' . $legacy['suffix']);
        self::assertSame(200, $this->save($client, $other, $legacy['slugs']['en'], false));
    }

    public function testRefusalsAnswer422And409And403(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client);
        $url = '/api/admin/content/' . $page['contentId'] . '/languages/';

        foreach ([['de', 'not_planned', 200], ['de', 'published', 422], ['de', 'draft', 200], ['de', 'draft', 422], ['de', 'absent', 422]] as [$locale, $to, $status]) {
            $response = $client->request('POST', $url . $locale . '/state', ['json' => ['to' => $to]]);
            self::assertSame($status, $response->getStatusCode(), $locale . ' to ' . $to . ' ' . $response->getContent(false));
        }
        $refused = $client->request('POST', $url . 'en/state', ['json' => ['to' => 'absent']]);
        self::assertSame('transition_not_allowed', $refused->toArray(false)['violations'][0]['code'] ?? '');
        self::assertSame(422, $client->request('POST', $url . 'en/state', ['json' => ['to' => 'unknown']])->getStatusCode());
        self::assertSame(400, $client->request('POST', $url . 'en/state', ['headers' => ['Content-Type' => 'application/json'], 'body' => '{broken'])->getStatusCode());
        self::assertSame(400, $client->request('POST', $url . 'en/state', ['json' => ['to' => 'draft', 'surprise' => 1]])->getStatusCode());
        self::assertSame(404, $client->request('POST', $url . 'xx/state', ['json' => ['to' => 'draft']])->getStatusCode());
        self::assertSame(404, $client->request('POST', '/api/admin/content/0197f0a0-0000-7000-8000-000000000009/languages/en/state', ['json' => ['to' => 'draft']])->getStatusCode());

        // A language without a working copy cannot get a draft; a stale version is a conflict.
        $this->removeLanguage($client, $page, 'it');
        self::assertSame(422, $client->request('POST', $url . 'it/state', ['json' => ['to' => 'draft']])->getStatusCode());
        $stale = $client->request('POST', $url . 'en/state', ['json' => ['to' => 'published', 'version' => 99]]);
        self::assertSame(409, $stale->getStatusCode());
        self::assertSame(1, $stale->toArray(false)['currentVersion'] ?? null);
    }

    public function testAnEditorWithoutThePublishRightIsRefusedAndTheRestIsUnauthenticated(): void
    {
        $admin = $this->admin();
        $page = $this->createPage($admin);
        $url = '/api/admin/content/' . $page['contentId'] . '/languages/en/state';
        $editor = $this->client(Profile::Editorial);
        // One container for all requests, so the switches below stay in force (the kernel would boot again per request).
        $editor->getKernelBrowser()->disableReboot();

        $this->grant(publish: false);
        $refused = $editor->request('POST', $url, ['json' => ['to' => 'published']]);
        self::assertSame(403, $refused->getStatusCode(), $refused->getContent(false));
        $this->grant(manage: false);
        $manage = $editor->request('POST', '/api/admin/content/' . $page['contentId'] . '/languages/pl/state', ['json' => ['to' => 'not_planned']]);
        self::assertSame(403, $manage->getStatusCode(), 'Without content.language.manage a language cannot be set to not planned.');
        $this->grant(manage: false);
        self::assertSame(200, $editor->request('POST', $url, ['json' => ['to' => 'published']])->getStatusCode(), 'The editor keeps the publish right of decision 6.');
        $this->grant();
        $anonymous = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        self::assertSame(401, $anonymous->request('POST', $url, ['json' => ['to' => 'published']])->getStatusCode());
        self::assertSame(401, $anonymous->request('GET', '/api/admin/content/' . $page['contentId'] . '/languages')->getStatusCode());
        self::assertSame(403, $this->client(Profile::Contact)->request('GET', '/api/admin/content/' . $page['contentId'] . '/languages')->getStatusCode());
        $noOrigin = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::signInAs($noOrigin, self::staff('no-origin-' . bin2hex(random_bytes(3)) . '@example.org'));
        self::assertSame(403, $noOrigin->request('POST', $url, ['json' => ['to' => 'draft']])->getStatusCode(), 'A request without a same-origin header is refused.');
    }

    public function testAPageWithoutStateRowsKeepsRenderingAndNoLanguageVanishesOnTheFirstChange(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client);
        // The old action publishes every language of a content on the legacy model.
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM content_language_state WHERE content_id = ?', [$page['contentId']]));
        $this->assertPublicLanguages($page, self::LOCALES);
        $derived = $client->request('GET', '/api/admin/content/' . $page['contentId'] . '/languages')->toArray()['languages'];
        self::assertSame(['published'], array_values(array_unique(array_column($derived, 'state'))));
        self::assertSame([0], array_values(array_unique(array_column($derived, 'version'))));

        // The first change writes the derived rows of all languages: the other six keep their public behaviour.
        $this->removeLanguage($client, $page, 'nl', false);
        $this->state($client, $page, 'pl', 'draft');
        self::assertSame(6, (int) self::db()->fetchOne('SELECT COUNT(*) FROM content_language_state WHERE content_id = ?', [$page['contentId']]));
        $this->assertPublicLanguages($page, ['en', 'de', 'fr', 'es', 'it']);

        // `absent` is a stored row: the content never falls back to the legacy model.
        $this->state($client, $page, 'pl', 'not_planned');
        $this->state($client, $page, 'pl', 'absent');
        self::assertSame('absent', array_column($client->request('GET', '/api/admin/content/' . $page['contentId'] . '/languages')->toArray()['languages'], 'state', 'locale')['pl']);
        $this->assertPublicLanguages($page, ['en', 'de', 'fr', 'es', 'it']);

        // The all-languages actions of the old editor map onto the per-language states.
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/withdraw', ['json' => new \stdClass()])->getStatusCode());
        $this->assertPublicLanguages($page, []);
        self::assertSame('draft', $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray()['status']);
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
        $this->assertPublicLanguages($page, ['en', 'de', 'fr', 'es', 'it']);
        self::assertSame('published', $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray()['status']);
    }

    /** #1495 (D-2): the strip sends the version it read, 0 for the derived rows of a page that only the old all-languages actions touched. */
    public function testTheStripChangesAPageAfterPublishAndUnpublishThroughTheListWithTheVersionItRead(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client, ['en']);
        $id = $page['contentId'];
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $id . '/publish', ['json' => new \stdClass()])->getStatusCode());
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $id . '/withdraw', ['json' => new \stdClass()])->getStatusCode());
        $read = array_column($client->request('GET', '/api/admin/content/' . $id . '/languages')->toArray()['languages'], null, 'locale')['en'];
        self::assertSame(0, $read['version']);

        $response = $client->request('POST', '/api/admin/content/' . $id . '/languages/en/state', ['json' => ['to' => 'published', 'version' => $read['version']]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $changed = array_column($response->toArray()['languages'], null, 'locale')['en'];
        self::assertSame('published', $changed['state']);

        $stale = $client->request('POST', '/api/admin/content/' . $id . '/languages/en/state', ['json' => ['to' => 'draft', 'version' => $read['version']]]);
        self::assertSame(409, $stale->getStatusCode(), 'The version it read is stale after the change.');
    }

    public function testTheFirstStripActionOnALegacyPageKeepsEveryPublishedLanguageUnchanged(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client, ['de', 'en']);
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/publish', ['json' => new \stdClass()])->getStatusCode());
        $public = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $read = static function () use ($public, $page): array {
            $out = [];

            foreach (['de', 'en'] as $locale) {
                $json = $public->request('GET', '/api/pages/' . $locale . '/' . $page['slugs'][$locale])->toArray();
                $out[$locale] = [$json['content']['title'], $json['content']['bodyHtml'], $json['alternates'], $json['content']['publishedAt'] ?? null];
            }

            return [$out, $public->request('GET', '/api/blog/sitemap.xml')->getContent()];
        };
        $publishedAt = self::db()->fetchOne('SELECT published_at FROM blog_post WHERE id = ?', [$page['contentId']]);
        $before = $read();

        // FR has no text: the strip action is the decision that it is not planned.
        $this->state($client, $page, 'fr', 'not_planned');
        self::assertSame($before, $read(), 'German and English render unchanged: title, body, alternates and sitemap.');
        self::assertSame(404, $public->request('GET', '/api/pages/fr/p-fr-' . $page['suffix'])->getStatusCode());

        foreach (['de', 'en'] as $locale) {
            $row = self::db()->fetchAssociative('SELECT s.state, s.published_at, p.kind, p.digest FROM content_language_state s JOIN content_snapshot p ON p.id = s.published_snapshot_id WHERE s.content_id = ? AND s.locale = ?', [$page['contentId'], $locale]);
            self::assertIsArray($row);
            self::assertSame('published', $row['state']);
            self::assertSame('published', $row['kind'], 'A published snapshot is built from the live row.');
            self::assertSame($publishedAt, $row['published_at'], 'publishedAt is kept.');
        }
    }

    public function testASaveNeverChangesTheStateOfAnotherLanguage(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client, ['de', 'en']);
        $this->state($client, $page, 'fr', 'not_planned');
        $this->rename($client, $page, 'de', 'Saved ' . $page['suffix']);
        self::assertSame('not_planned', array_column($client->request('GET', '/api/admin/content/' . $page['contentId'] . '/languages')->toArray()['languages'], 'state', 'locale')['fr'], 'A language without text keeps its decision across saves.');
    }

    public function testMaterialisingAndRemovingALanguageWriteAuditEventsWithoutFieldContents(): void
    {
        $client = $this->admin();
        $client->getKernelBrowser()->disableReboot();
        $page = $this->createPage($client, ['de', 'en', 'fr']);
        // The log handler is reset after every request: read the records of each request right after it.
        $audit = static function () use ($page): array {
            $records = array_filter(self::getContainer()->get('monolog.handler.main')->getRecords(), static fn ($r): bool => 'content_language_state' === ($r->context['event'] ?? null) && ($r->context['contentId'] ?? null) === $page['contentId']);

            return array_values(array_map(static fn ($r): array => $r->context, $records));
        };
        $this->state($client, $page, 'de', 'published');
        $strip = $audit();
        $this->removeLanguage($client, $page, 'fr');
        $removal = $audit();

        // The first strip action materialises the legacy rows of every language (from "legacy"), then de goes draft to published.
        self::assertEqualsCanonicalizing(['de:legacy>draft', 'en:legacy>draft', 'fr:legacy>draft', 'de:draft>published'], array_map(static fn (array $c): string => $c['locale'] . ':' . $c['from'] . '>' . $c['to'], $strip));
        self::assertSame(['fr:draft>absent'], array_map(static fn (array $c): string => $c['locale'] . ':' . $c['from'] . '>' . $c['to'], $removal));
        self::assertEqualsCanonicalizing(['actorId', 'contentId', 'event', 'from', 'locale', 'result', 'to'], array_keys($removal[0]));
        self::assertNotSame('scheduler', $removal[0]['actorId']);
        self::assertStringNotContainsString('Title de', json_encode([...$strip, ...$removal], JSON_THROW_ON_ERROR));
    }

    public function testRemovingALanguageNeedsTheRightToManageLanguages(): void
    {
        $admin = $this->admin();
        $page = $this->createPage($admin, ['de', 'en', 'fr']);
        $this->state($admin, $page, 'fr', 'not_planned');
        $editor = $this->client(Profile::Editorial);
        $editor->getKernelBrowser()->disableReboot();
        $current = $editor->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray();
        $without = array_values(array_filter($current['translations'], static fn (array $t): bool => 'fr' !== $t['locale']));
        $change = ['status' => $current['status'], 'publishedAt' => $current['publishedAt'], 'version' => $current['version'], 'categoryIds' => [], 'translations' => $without];
        $this->grant(manage: false);
        self::assertSame(403, $editor->request('PUT', '/api/admin/blog/posts/' . $page['contentId'], ['json' => $change])->getStatusCode(), 'Only blog.write: the text and snapshots of a language stay.');
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM blog_post_translation WHERE post_id = ? AND locale = 'fr'", [$page['contentId']]));
        $this->grant();
        self::assertSame(200, $editor->request('PUT', '/api/admin/blog/posts/' . $page['contentId'], ['json' => $change])->getStatusCode());
    }

    public function testSnapshotsArePrunedToTenAndNeverTheOneThatIsPublic(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client);
        $this->state($client, $page, 'en', 'published');
        $published = self::db()->fetchOne("SELECT published_snapshot_id FROM content_language_state WHERE content_id = ? AND locale = 'en'", [$page['contentId']]);

        for ($i = 1; $i <= 13; ++$i) {
            $this->rename($client, $page, 'en', 'Edit ' . $i . ' ' . $page['suffix']);
        }
        $kept = (int) self::db()->fetchOne("SELECT COUNT(*) FROM content_snapshot WHERE content_id = ? AND locale = 'en'", [$page['contentId']]);
        self::assertGreaterThan(9, $kept);
        self::assertLessThanOrEqual(11, $kept, 'The latest ten per content and language stay, plus the published one when it is older.');
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM content_snapshot WHERE id = ?', [$published]), 'The published snapshot is never pruned.');
        self::assertSame('Title en ' . $page['suffix'], $client->request('GET', '/api/pages/en/' . $page['slugs']['en'])->toArray()['content']['title']);

        $this->removeLanguage($client, $page, 'de', false);
        $version = $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray()['version'];
        self::assertSame(200, $client->request('POST', '/api/admin/blog/posts/' . $page['contentId'] . '/trash', ['json' => ['version' => $version]])->getStatusCode());
        $deleted = $client->request('DELETE', '/api/admin/blog/posts/' . $page['contentId'], ['headers' => ['Content-Type' => 'application/json'], 'body' => '{}']);
        self::assertSame(204, $deleted->getStatusCode(), $deleted->getContent(false));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM content_snapshot WHERE content_id = ?', [$page['contentId']]));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM content_language_state WHERE content_id = ?', [$page['contentId']]));
    }

    public function testAPublishedOrScheduledLanguageCannotLeaveTheContent(): void
    {
        $client = $this->admin();
        $page = $this->createPage($client);
        $this->state($client, $page, 'en', 'published');
        $current = $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray();
        $without = array_values(array_filter($current['translations'], static fn (array $t): bool => 'en' !== $t['locale']));
        $response = $client->request('PUT', '/api/admin/blog/posts/' . $page['contentId'], ['json' => ['status' => $current['status'], 'publishedAt' => $current['publishedAt'], 'version' => $current['version'], 'categoryIds' => [], 'translations' => $without]]);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame('language_in_use', $response->toArray(false)['violations'][0]['code'] ?? '');
        self::assertSame('published', array_column($client->request('GET', '/api/admin/content/' . $page['contentId'] . '/languages')->toArray()['languages'], 'state', 'locale')['en']);
    }

    /**
     * R-32-34 and R-32-66: the languages in `$expected` answer 200 and are listed everywhere; every other language answers
     * 404 without its title, and neither the alternates, the sitemap nor the hreflang links name it.
     *
     * @param array{contentId: string, suffix: string, slugs: array<string, string>} $page
     * @param list<string>                                                           $expected
     */
    private function assertPublicLanguages(array $page, array $expected): void
    {
        $public = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $sitemap = $public->request('GET', '/api/blog/sitemap.xml')->getContent();
        $root = $public->request('GET', '/sitemap.xml');
        self::assertSame(200, $root->getStatusCode());
        self::assertSame($sitemap, $root->getContent(), 'Root discovery retains exactly the published-language projection.');
        $document = new \DOMDocument();
        self::assertTrue($document->loadXML($sitemap, LIBXML_NONET));
        $xpath = new \DOMXPath($document);
        $xpath->registerNamespace('s', 'http://www.sitemaps.org/schemas/sitemap/0.9');
        $xpath->registerNamespace('x', 'http://www.w3.org/1999/xhtml');
        // Language roots and system pages have their own alternates, independent of this Page's publication.
        $entries = '//s:url[contains(s:loc, "' . $page['suffix'] . '")]';
        self::assertSame((float) count($expected), $xpath->evaluate('count(' . $entries . ')'));

        foreach (self::LOCALES as $locale) {
            $response = $public->request('GET', '/api/pages/' . $locale . '/' . $page['slugs'][$locale]);
            $path = '/' . $locale . '/' . $page['slugs'][$locale];
            $blog = $public->request('GET', '/api/blog/posts/' . $locale . '/' . $page['slugs'][$locale]);

            if (\in_array($locale, $expected, true)) {
                self::assertSame(200, $response->getStatusCode(), $locale . ' ' . $response->getContent(false));
                $json = $response->toArray();
                self::assertSame($expected, array_column($json['alternates'], 'locale'), 'The alternates of ' . $locale . ' are the public languages.');
                self::assertSame($expected, array_column($json['content']['alternates'], 'locale'));
                self::assertStringContainsString('hreflang="' . $locale . '" href="http://localhost' . $path . '"', $sitemap);
                self::assertStringContainsString($path . '"', $sitemap);
            } else {
                self::assertSame(404, $response->getStatusCode(), $locale);
                self::assertStringNotContainsString('Title ' . $locale, $response->getContent(false), 'A 404 leaks no title.');
                self::assertStringNotContainsString($path . '"', $sitemap);
                self::assertStringNotContainsString($path . '</loc>', $sitemap);
                // A root may advertise its own locale, but no entry may link to this translation.
                self::assertSame(0.0, $xpath->evaluate('count(//s:loc[contains(., "' . $path . '")] | //x:link[contains(@href, "' . $path . '")])'));
                self::assertSame(0.0, $xpath->evaluate('count(' . $entries . '/x:link[@hreflang="' . $locale . '"])'));
                self::assertSame(404, $blog->getStatusCode(), 'The blog endpoints do not leak a page that is not public in ' . $locale . '.');
            }
        }

        foreach (self::LOCALES as $locale) {
            $listing = $public->request('GET', '/api/blog/posts?locale=' . $locale)->getContent();
            self::assertStringNotContainsString('p-' . $locale . '-' . $page['suffix'], $listing, 'The public post listing never shows a managed Page (issue 1391), whatever its language state.');
        }
    }

    /**
     * @param array{contentId: string, suffix: string, slugs: array<string, string>} $page
     *
     * @return array<string, mixed>
     */
    private function state(Client $client, array $page, string $locale, string $to): array
    {
        $response = $client->request('POST', '/api/admin/content/' . $page['contentId'] . '/languages/' . $locale . '/state', ['json' => ['to' => $to]]);
        self::assertSame(200, $response->getStatusCode(), $locale . ' to ' . $to . ': ' . $response->getContent(false));

        return array_column($response->toArray()['languages'], null, 'locale')[$locale];
    }

    /** Saves the English working copy of a content with a new slug; returns the status code.
     * @param array{contentId: string, suffix: string, slugs: array<string, string>} $page */
    private function save(Client $client, array $page, string $slug, bool $assert = true): int
    {
        $current = $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray();
        $rows = array_map(static fn (array $t): array => 'en' === $t['locale'] ? [...$t, 'slug' => $slug] : $t, $current['translations']);
        $response = $client->request('PUT', '/api/admin/blog/posts/' . $page['contentId'], ['json' => ['status' => $current['status'], 'publishedAt' => $current['publishedAt'], 'version' => $current['version'], 'categoryIds' => [], 'translations' => $rows]]);
        self::assertTrue(!$assert || 200 === $response->getStatusCode(), $response->getContent(false));

        return $response->getStatusCode();
    }

    /** Saves a new working copy of one language (a content save is "save draft").
     * @param array{contentId: string, suffix: string, slugs: array<string, string>} $page */
    private function rename(Client $client, array $page, string $locale, string $title): void
    {
        $current = $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray();
        $rows = array_map(static fn (array $t): array => 'en' === $t['locale'] && 'en' === $locale || $t['locale'] === $locale ? [...$t, 'title' => $title] : $t, $current['translations']);
        $response = $client->request('PUT', '/api/admin/blog/posts/' . $page['contentId'], ['json' => ['status' => $current['status'], 'publishedAt' => $current['publishedAt'], 'version' => $current['version'], 'categoryIds' => [], 'translations' => $rows]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
    }

    /** @param array{contentId: string, suffix: string, slugs: array<string, string>} $page */
    private function removeLanguage(Client $client, array $page, string $locale, bool $expectOk = true): void
    {
        $current = $client->request('GET', '/api/admin/blog/posts/' . $page['contentId'])->toArray();
        $rows = array_values(array_filter($current['translations'], static fn (array $t): bool => $t['locale'] !== $locale));
        $response = $client->request('PUT', '/api/admin/blog/posts/' . $page['contentId'], ['json' => ['status' => $current['status'], 'publishedAt' => $current['publishedAt'], 'version' => $current['version'], 'categoryIds' => [], 'translations' => $rows]]);
        self::assertTrue(!$expectOk || 200 === $response->getStatusCode() || 422 === $response->getStatusCode(), $response->getContent(false));
    }

    /** A page in the given languages (default all seven) on the legacy model (draft), routed at /{locale}/{slug}.
     * @param list<string>                    $locales
     * @param list<array<string, mixed>>|null $blocks
     *
     * @return array{contentId: string, suffix: string, slugs: array<string, string>} */
    private function createPage(Client $client, array $locales = self::LOCALES, ?array $blocks = null): array
    {
        $suffix = 'x' . bin2hex(random_bytes(4)); // digits alone could read as a telephone number
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $translations = $slugs = $labels = [];

        foreach ($locales as $locale) {
            $slug = 'p-' . $locale . '-' . $suffix;
            $translations[] = ['locale' => $locale, 'title' => 'Title ' . $locale . ' ' . $suffix, 'slug' => $slug, 'excerpt' => 'Teaser ' . $locale, 'bodyMarkdown' => 'Body ' . $locale];
            $slugs[$locale] = ['slug' => $slug, 'automatic' => false];
            $labels[$locale] = 'Label ' . $locale . ' ' . $suffix;
        }
        $content = ['status' => 'draft', 'publishedAt' => null, 'categoryIds' => [], 'tagIds' => [], 'teaserMediaId' => null, 'translations' => $translations];

        if (null !== $blocks) {
            $content['blocks'] = $blocks;
        }

        $body = ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'page', 'labels' => $labels, 'parentId' => null, 'visible' => true, 'newTab' => false, 'page' => ['slugs' => $slugs, 'members' => [], 'published' => true, 'listing' => 'blog'], 'content' => $content];
        $response = $client->request('POST', '/api/admin/pages', ['json' => $body]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $managed = array_find($response->toArray()['pages'], static fn (array $p): bool => ($p['slugs']['en']['slug'] ?? '') === 'p-en-' . $suffix);

        return ['contentId' => $managed['contentId'], 'suffix' => $suffix, 'slugs' => array_map(static fn (array $s): string => $s['slug'], $slugs)];
    }

    private function grant(bool $publish = true, bool $manage = true): void
    {
        $permissions = self::getContainer()->get(BlogPermissions::class);
        $permissions->publish = $publish;
        $permissions->manage = $manage;
    }

    /** A time relative to the test clock (2031 in every functional test), as ISO 8601 or in the given format. */
    private function at(int $seconds, string $format = 'Y-m-d\TH:i:s\Z'): string
    {
        return self::getContainer()->get(Clock::class)->now()->modify(\sprintf('%+d seconds', $seconds))->format($format);
    }

    private function admin(): Client
    {
        return $this->client(Profile::Admin);
    }

    private function client(Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff($profile->name . '-' . bin2hex(random_bytes(3)) . '@example.org', profiles: [$profile]));

        return $client;
    }
}
