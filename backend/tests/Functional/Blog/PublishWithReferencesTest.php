<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\ChangeLanguageState;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Blog\Infrastructure\Scheduler\PromoteScheduledLanguages;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Application\MediaReferences;
use App\Core\Media\Domain\MediaAddress;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\BlogPermissions;
use App\Tests\Support\PublicationMedia;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use App\Tests\Support\UpgradeQueries;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Scheduler\Messenger\ServiceCallMessage;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class PublishWithReferencesTest extends ApiTestCase
{
    use StaffAccounts;
    use PublicationMedia;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    protected function tearDown(): void
    {
        $this->cleanPublicationMedia();
        parent::tearDown();
    }

    public function testAllThreeWritesReleaseBothImagesWithTheCallerAsActor(): void
    {
        $client = $this->editor();

        foreach (['publish', 'state', 'put'] as $mode) {
            $one = $this->readyImage();
            $two = $this->readyImage();
            $body = $this->body($one->id, $two->id);
            $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
            $items = $this->items($one, $two);
            $response = match ($mode) {
                'publish' => $this->send($client, 'POST', '/api/admin/blog/posts/' . $post['id'] . '/publish', ['releaseMedia' => $items]),
                'state'   => $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'published', 'releaseMedia' => $items]),
                default   => $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => 1, 'status' => 'published', 'publishedAt' => '2000-01-01T00:00:00Z', 'releaseMedia' => $items]),
            };
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

            if ('publish' === $mode) {
                self::assertSame(200, $this->send($client, 'POST', '/api/admin/blog/posts/' . $post['id'] . '/publish', ['releaseMedia' => $items])->getStatusCode());
            }
            self::assertSame(200, $client->request('GET', '/api/blog/posts/en/' . $body['translations'][0]['slug'])->getStatusCode());

            foreach ([$one, $two] as $image) {
                $em = self::getContainer()->get(EntityManagerInterface::class);
                $em->clear();
                $released = $em->find(MediaAsset::class, $image->id);
                self::assertInstanceOf(MediaAsset::class, $released);
                self::assertNotNull($released->releasedProfile);
                self::assertNotNull($released->releaseEvidence);
                self::assertSame(self::db()->fetchOne('SELECT id FROM app_user WHERE email = ?', ['references@example.invalid']), $released->releaseEvidence['decision']['actor']);
            }
        }
    }

    public function testPublicationReceiptsExcludeAnImageReleasedSinceSelection(): void
    {
        $client = $this->editor();
        $first = $this->readyImage();
        $second = $this->readyImage();
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $this->body($first->id, $second->id))->toArray();
        $items = $this->items($first, $second);
        $url = '/api/admin/blog/posts/' . $post['id'] . '/publish';

        self::assertSame(200, $this->send($client, 'POST', '/api/admin/media/' . $first->id . '/release', ['version' => 1, 'released' => true])->getStatusCode());
        $published = $this->send($client, 'POST', $url, ['releaseMedia' => $items])->toArray();
        self::assertSame([$second->id], $published['releasedMediaIds']);
        self::assertSame([], $this->send($client, 'POST', $url, ['releaseMedia' => $items])->toArray()['releasedMediaIds']);
    }

    public function testAuthorizationAndRefusalsNeverReleaseOrSaveAnything(): void
    {
        $client = $this->editor();
        $one = $this->readyImage();
        $two = $this->readyImage([]);
        $body = $this->body($one->id, $two->id);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $url = '/api/admin/blog/posts/' . $post['id'] . '/publish';
        $permissions = self::getContainer()->get(BlogPermissions::class);
        $permissions->mediaPublish = false;
        self::assertSame(403, $this->send($client, 'POST', $url, ['releaseMedia' => $this->items($one, $two)])->getStatusCode());
        self::assertSame(403, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'published', 'releaseMedia' => $this->items($one, $two)])->getStatusCode());
        self::assertSame(403, $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => 1, 'status' => 'published', 'releaseMedia' => $this->items($one, $two)])->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM content_language_state'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset WHERE released_profile IS NOT NULL'));
        $without = $this->send($client, 'POST', $url);
        self::assertSame(422, $without->getStatusCode());
        self::assertCount(2, $without->toArray(false)['references']);
        $permissions->mediaPublish = true;
        $permissions->publish = false;
        self::assertSame(403, $this->send($client, 'POST', $url, ['releaseMedia' => $this->items($one, $two)])->getStatusCode());
        self::assertSame(403, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'published', 'releaseMedia' => $this->items($one, $two)])->getStatusCode());
        $permissions->publish = true;
        $invalid = $this->send($client, 'POST', $url, ['releaseMedia' => $this->items($one, $two)]);
        self::assertSame(422, $invalid->getStatusCode(), $invalid->getContent(false));
        self::assertSame([['field' => 'releaseMedia.' . $two->id, 'code' => 'alt_missing']], $invalid->toArray(false)['violations']);
        self::assertCount(2, $invalid->toArray(false)['references']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset WHERE released_profile IS NOT NULL'));
        self::assertSame(['status' => 'draft', 'version' => 1], self::db()->fetchAssociative('SELECT status, version FROM blog_post WHERE id = ?', [$post['id']]));
    }

    public function testRichTextPairPreflightAndPublicationReleaseBothReferencesFromTheSameSnapshot(): void
    {
        $client = $this->editor();
        $light = $this->readyImage();
        $dark = $this->readyImage(['en' => 'PRIVATE-DARK-ALT']);
        $source = "```bx-image\n" . json_encode([
            'id'     => $light->id,
            'darkId' => $dark->id,
            'alt'    => 'Shared public alt',
        ], \JSON_THROW_ON_ERROR) . "\n```";
        $body = $this->body($light->id, $light->id);
        $body['translations'][0]['bodyMarkdown'] = $source;
        $created = $this->send($client, 'POST', '/api/admin/blog/posts', $body);
        self::assertSame(201, $created->getStatusCode(), $created->getContent(false));
        $post = $created->toArray();
        $path = '/api/admin/blog/posts/' . $post['id'];
        $check = $client->request('GET', '/api/admin/content/' . $post['id'] . '/publication-check');
        self::assertSame(200, $check->getStatusCode(), $check->getContent(false));
        $preflight = $check->toArray();
        self::assertEqualsCanonicalizing([$light->id, $dark->id], array_column($preflight['references'], 'id'));
        $refused = $this->send($client, 'POST', $path . '/publish', ['releaseMedia' => $this->items($light)]);
        self::assertSame(422, $refused->getStatusCode());
        self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$light->id]));
        self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$dark->id]));
        $published = $this->send($client, 'POST', $path . '/publish', ['releaseMedia' => $this->items($light, $dark)]);
        self::assertSame(200, $published->getStatusCode(), $published->getContent(false));

        foreach ([$light, $dark] as $image) {
            self::assertNotNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));
        }
        $public = $client->request('GET', '/api/blog/posts/en/' . $body['translations'][0]['slug'])->toArray();
        self::assertStringContainsString($dark->id, $public['bodyHtml']);
        self::assertStringContainsString('Shared public alt', $public['bodyHtml']);
        self::assertStringNotContainsString('PRIVATE-DARK-ALT', $public['bodyHtml']);
        self::assertSame(1, substr_count($public['bodyHtml'], '<img '));
    }

    public function testImageAndContentVersionsAndStrictInputAreCheckedBeforeRelease(): void
    {
        $client = $this->editor();
        $image = $this->readyImage();
        $body = $this->body($image->id, $image->id);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $url = '/api/admin/blog/posts/' . $post['id'];
        $release = $this->items($image);
        $stale = $this->send($client, 'POST', $url . '/publish', ['releaseMedia' => [['id' => $image->id, 'version' => 9]]]);
        self::assertSame(422, $stale->getStatusCode());
        self::assertSame('version_conflict', $stale->toArray(false)['violations'][0]['code']);
        self::assertSame(409, $this->send($client, 'PUT', $url, [...$body, 'version' => 9, 'status' => 'published', 'publishedAt' => '2000-01-01T00:00:00Z', 'releaseMedia' => $release])->getStatusCode());
        self::assertSame(409, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'published', 'version' => 9, 'releaseMedia' => $release])->getStatusCode());

        foreach ([null, [$release[0], $release[0]], [['id' => $image->id, 'version' => 1, 'extra' => true]], array_fill(0, 201, $release[0])] as $items) {
            self::assertSame(422, $this->send($client, 'POST', $url . '/publish', ['releaseMedia' => $items])->getStatusCode());
        }
        self::assertSame(422, $this->send($client, 'PUT', $url, [...$body, 'version' => 1, 'releaseMedia' => []])->getStatusCode());
        self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));
    }

    /**
     * A schedule keeps the images private until it runs, and it keeps the names its author was shown (#2596): the
     * promotion gives exactly those and derives none. An image the dialog sent no name for, and every image of a plan
     * from before names existed, goes public under its plain address. A title somebody changes after scheduling
     * changes nothing.
     */
    public function testSchedulingAndLegacyFuturePutKeepImagesPrivateUntilPromotion(): void
    {
        $client = $this->editor();

        foreach ([['state', false], ['legacy', false], ['state', true], ['legacy', true]] as [$mode, $oldPlan]) {
            $one = $this->readyImage();
            $two = $this->readyImage();
            $body = $this->body($one->id, $two->id);
            $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
            $at = self::getContainer()->get(Clock::class)->now()->modify('+1 hour')->format(DATE_ATOM);
            // The dialog showed "mountain" for the first image; the second comes as from a client that saw no name.
            $items = [['id' => $one->id, 'version' => $one->version, 'name' => 'mountain'], ['id' => $two->id, 'version' => $two->version]];
            $response = 'state' === $mode
                ? $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'scheduled', 'publishAt' => $at, 'releaseMedia' => $items])
                : $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => 1, 'status' => 'published', 'publishedAt' => $at, 'releaseMedia' => $items]);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

            if ('legacy' === $mode) {
                self::assertSame('scheduled', $response->toArray()['publicationState']);
            }
            $current = $client->request('GET', '/api/admin/blog/posts/' . $post['id'])->toArray();
            $saved = $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => $current['version'], 'status' => 'published', 'publishedAt' => $at]);
            self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
            self::assertSame('scheduled', $saved->toArray()['publicationState']);
            self::assertSame(0, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());

            foreach ([$one, $two] as $image) {
                self::assertSame([null, null], array_values((array) self::db()->fetchAssociative('SELECT released_profile, public_name FROM media_asset WHERE id = ?', [$image->id])), 'A schedule releases and names nothing yet.');
                self::assertSame(404, $client->request('GET', $image->variants[0]['url'])->getStatusCode());
            }
            $detail = '/api/pages/en/blog/' . $body['translations'][0]['slug'];
            self::assertSame(404, $client->request('GET', $detail)->getStatusCode());
            $plan = json_decode((string) self::db()->fetchOne('SELECT release_plan FROM content_language_state WHERE content_id = ? AND locale = ?', [$post['id'], 'en']), true, flags: JSON_THROW_ON_ERROR);
            self::assertSame([$one->id => 'mountain'], $plan['names'], 'The plan holds the name that was shown, and none for the image without one.');

            if ($oldPlan) {
                // As scheduled before the upgrade: the plan knows its images and its author, and no name.
                unset($plan['names']);
                self::db()->update('content_language_state', ['release_plan' => json_encode($plan, JSON_THROW_ON_ERROR)], ['content_id' => $post['id']]);
            }
            // Somebody edits the texts while the schedule waits: what was not shown at scheduling is no name.
            self::db()->update('media_asset', ['title' => json_encode(['en' => 'Renamed after scheduling canary'], JSON_THROW_ON_ERROR), 'alt' => json_encode(['en' => 'Another alt text canary'], JSON_THROW_ON_ERROR)], ['id' => $one->id]);
            self::db()->update('media_asset', ['title' => json_encode(['en' => 'Renamed after scheduling canary'], JSON_THROW_ON_ERROR)], ['id' => $two->id]);
            $this->due($post['id']);
            self::assertSame(1, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());

            self::assertSame(200, $client->request('GET', $detail)->getStatusCode());

            foreach ([[$one, $oldPlan ? null : 'mountain'], [$two, null]] as [$image, $name]) {
                self::assertSame($name, self::db()->fetchOne('SELECT public_name FROM media_asset WHERE id = ?', [$image->id]), $mode . ($oldPlan ? ', old plan' : ''));
                // The page gets the address the promotion made; a stored address without the name moves to it (#2596).
                $public = self::getContainer()->get(MediaReferences::class)->publicImages([$image->id], 'en')[$image->id]['variants'][0]['url'] ?? null;
                self::assertSame(MediaAddress::image($image->id, (string) $image->profile(), $name, $image->variants[0]['width']), $public);
                self::assertStringNotContainsString('canary', $public);
                self::assertSame(200, $client->request('GET', $public)->getStatusCode());
                $stored = $client->request('GET', $image->variants[0]['url']);
                self::assertSame(null === $name ? [200, []] : [301, [$public]], [$stored->getStatusCode(), $stored->getHeaders(false)['location'] ?? []]);
            }
            self::assertSame('published', self::db()->fetchOne('SELECT state FROM content_language_state WHERE content_id = ?', [$post['id']]));
        }
    }

    public function testSchedulingADraftWithImagesReservesItsListingBeforeRelease(): void
    {
        $client = $this->editor();
        $one = $this->readyImage();
        $two = $this->readyImage();
        $body = $this->body($one->id, $two->id);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $url = '/api/admin/content/' . $post['id'];
        $draft = $client->request('GET', $url)->toArray();
        self::assertSame([], $draft['placements']);

        $response = $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [
            ...$body,
            'version'      => 1,
            'status'       => 'published',
            'publishedAt'  => '2099-01-01T00:00:00Z',
            'listingId'    => $draft['blogListings'][0]['id'],
            'releaseMedia' => $this->items($one, $two),
        ]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertCount(1, $client->request('GET', $url)->toArray()['placements']);
        self::assertSame(404, $client->request('GET', '/api/pages/en/blog/' . $body['translations'][0]['slug'])->getStatusCode());
    }

    public function testPublishingPlacesThePostAndNamesItsImageInOneRequest(): void
    {
        $client = $this->editor();
        $one = $this->readyImage();
        $two = $this->readyImage();
        $body = $this->body($one->id, $two->id);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $url = '/api/admin/blog/posts/' . $post['id'];
        $listing = $client->request('GET', '/api/admin/content/' . $post['id'])->toArray()['blogListings'][0];
        $detail = '/api/pages/en/blog/' . $body['translations'][0]['slug'];
        self::assertSame(404, $client->request('GET', $detail)->getStatusCode());

        $published = $this->send($client, 'POST', $url . '/publish', [
            'listingId'    => $listing['id'],
            'releaseMedia' => [['id' => $one->id, 'version' => $one->version, 'name' => 'mountain'], ['id' => $two->id, 'version' => $two->version]],
        ]);
        self::assertSame(200, $published->getStatusCode(), $published->getContent(false));
        self::assertSame(200, $client->request('GET', $detail)->getStatusCode());
        self::assertSame('mountain', self::db()->fetchOne('SELECT public_name FROM media_asset WHERE id = ?', [$one->id]));
    }

    /** A publication that runs at once names like the schedule: with the names the request carries, and no others. */
    public function testPublishingAtOnceStoresTheNamesTheRequestCarriesAndRefusesWhatIsNoName(): void
    {
        $client = $this->editor();

        foreach (['publish', 'put', 'state'] as $mode) {
            $one = $this->readyImage();
            $two = $this->readyImage();
            $body = $this->body($one->id, $two->id);
            $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
            $send = fn (array $items): ResponseInterface => match ($mode) {
                'publish' => $this->send($client, 'POST', '/api/admin/blog/posts/' . $post['id'] . '/publish', ['releaseMedia' => $items]),
                'put'     => $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => 1, 'status' => 'published', 'publishedAt' => '2000-01-01T00:00:00Z', 'releaseMedia' => $items]),
                default   => $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'published', 'releaseMedia' => $items]),
            };

            // What the website masks, another form and another type are no name: nothing is released or published.
            foreach (['call-0211-7654321', 'A Mountain', '', null, 7] as $name) {
                $refused = $send([['id' => $one->id, 'version' => $one->version, 'name' => $name], ['id' => $two->id, 'version' => $two->version]]);
                self::assertSame(422, $refused->getStatusCode(), $mode . ' ' . json_encode($name, JSON_THROW_ON_ERROR));
                self::assertSame([['field' => 'releaseMedia', 'code' => 'invalid']], $refused->toArray(false)['violations']);
            }
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset WHERE released_profile IS NOT NULL AND id IN (?, ?)', [$one->id, $two->id]));

            $published = $send([['id' => $one->id, 'version' => $one->version, 'name' => 'mountain'], ['id' => $two->id, 'version' => $two->version]]);
            self::assertSame(200, $published->getStatusCode(), $mode . ' ' . $published->getContent(false));
            self::assertEquals([$one->id => 'mountain', $two->id => null], self::db()->fetchAllKeyValue('SELECT id, public_name FROM media_asset WHERE released_profile IS NOT NULL AND id IN (?, ?)', [$one->id, $two->id]), $mode);
        }
    }

    public function testReactivationPromotesOverdueLanguagesBeyondOneBatch(): void
    {
        $client = $this->editor();
        $container = self::getContainer();
        $now = $container->get(Clock::class)->now();
        $ids = [];

        for ($i = 0; $i < 101; ++$i) {
            $body = ['status' => 'draft', 'translations' => [['locale' => 'en', 'title' => 'Scheduled', 'slug' => 'scheduled-' . $i, 'excerpt' => '', 'bodyMarkdown' => 'Ready']]];
            $id = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray()['id'];
            $ids[] = $id;
            $this->send($client, 'POST', '/api/admin/content/' . $id . '/languages/en/state', ['to' => 'scheduled', 'publishAt' => $now->modify('+1 hour')->format(DATE_ATOM)])->getContent();
        }
        $states = $container->get(ModuleStates::class);
        $states->save('blog', false);

        foreach ($ids as $index => $id) {
            self::db()->update('content_language_state', ['publish_at' => $now->modify('-' . ($index + 1) . ' days')->format('Y-m-d H:i:s')], ['content_id' => $id, 'locale' => 'en']);
        }

        foreach ([false, true] as $enabled) {
            $states->save('blog', $enabled);
            $container->get('messenger.bus.default')->dispatch(new ServiceCallMessage(PromoteScheduledLanguages::class));

            foreach ($ids as $id) {
                self::assertSame($enabled ? 'published' : 'scheduled', self::db()->fetchOne("SELECT state FROM content_language_state WHERE content_id = ? AND locale = 'en'", [$id]));
            }
        }
    }

    public function testPromotionFailureRollsBackReleasesAndReturnsToDraftOnce(): void
    {
        $client = $this->editor();
        $one = $this->readyImage();
        $two = $this->readyImage();
        $body = $this->body($one->id, $two->id);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $url = '/api/admin/content/' . $post['id'] . '/languages/en/state';
        $at = self::getContainer()->get(Clock::class)->now()->modify('+1 hour')->format(DATE_ATOM);
        self::assertSame(200, $this->send($client, 'POST', $url, ['to' => 'scheduled', 'publishAt' => $at, 'releaseMedia' => $this->items($one, $two)])->getStatusCode());
        $laterImage = $this->readyImage();
        $later = $this->send($client, 'POST', '/api/admin/blog/posts', $this->body($laterImage->id, $laterImage->id))->toArray();
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $later['id'] . '/languages/en/state', ['to' => 'scheduled', 'publishAt' => $at, 'releaseMedia' => $this->items($laterImage)])->getStatusCode());
        self::db()->update('media_asset', ['alt' => '{}'], ['id' => $two->id]);
        // What docs/media.md tells an operator to look for before the update.
        self::assertSame([$post['id']], array_values(array_unique(UpgradeQueries::picturesWithoutDescription(self::db())[$two->id] ?? [])));
        $this->due($post['id']);
        $this->due($later['id']);
        self::db()->update('content_language_state', ['publish_at' => self::getContainer()->get(Clock::class)->now()->modify('-2 seconds')->format('Y-m-d H:i:s')], ['content_id' => $post['id']]);
        self::assertSame(1, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());
        self::assertSame('published', self::db()->fetchOne('SELECT state FROM content_language_state WHERE content_id = ?', [$later['id']]));
        self::assertNotNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$laterImage->id]));
        self::assertSame(0, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());
        $states = $client->request('GET', '/api/admin/blog/posts/' . $post['id'])->toArray()['languageStates'];
        $en = array_column($states, null, 'locale')['en'];
        self::assertSame(['draft', 'alt_missing'], [$en['state'], $en['publishFailure']]);

        foreach ([$one, $two] as $image) {
            self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));
        }
        self::assertSame(422, $this->send($client, 'POST', $url, ['to' => 'draft', 'releaseMedia' => []])->getStatusCode());
        self::db()->update('media_asset', ['alt' => '{"en":"Restored"}'], ['id' => $two->id]);
        $published = $this->send($client, 'POST', $url, ['to' => 'published', 'releaseMedia' => $this->items($one, $two)]);
        self::assertSame(200, $published->getStatusCode(), $published->getContent(false));
        self::assertNull(array_column($published->toArray()['languages'], 'publishFailure', 'locale')['en']);
    }

    public function testWithdrawIgnoresTheBodyAndPublishKeepsLegacyEmptyBodies(): void
    {
        $client = $this->editor();
        $image = $this->readyImage();
        $body = $this->body($image->id, $image->id);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $url = '/api/admin/blog/posts/' . $post['id'];
        self::assertSame(200, $this->send($client, 'POST', $url . '/publish', ['releaseMedia' => $this->items($image)])->getStatusCode());

        foreach (['[]', '{}', 'ignored body'] as $raw) {
            $options = ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => $raw];
            self::assertSame(200, $client->request('POST', $url . '/withdraw', $options)->getStatusCode());
            self::assertSame('draft', self::db()->fetchOne('SELECT status FROM blog_post WHERE id = ?', [$post['id']]));
            $options['body'] = 'ignored body' === $raw ? '' : $raw;
            self::assertSame(200, $client->request('POST', $url . '/publish', $options)->getStatusCode());
            self::assertSame('published', self::db()->fetchOne('SELECT status FROM blog_post WHERE id = ?', [$post['id']]));
        }
    }

    public function testPreflightMergesUsesIsReadOnlyAndHidesAssetsWithoutPermission(): void
    {
        $client = $this->editor();
        $image = $this->readyImage();
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $this->body($image->id, $image->id))->toArray();
        $url = '/api/admin/content/' . $post['id'] . '/publication-check';
        $before = TableSnapshot::table(self::db(), 'blog_post');
        $response = $client->request('GET', $url);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $check = $response->toArray();
        self::assertCount(1, $check['references']);
        self::assertSame([['place' => 'teaser'], ['place' => 'text', 'locale' => 'en']], $check['references'][0]['usedIn']);
        self::assertSame(['ROLE_ADMIN', 'ROLE_EDITORIAL'], $check['releasableBy']);
        self::assertSame('releasable', $check['references'][0]['state']);
        self::assertNotNull($check['references'][0]['asset']);
        $permissions = self::getContainer()->get(BlogPermissions::class);
        $permissions->mediaRead = false;
        $permissions->mediaPublish = false;
        $hidden = $client->request('GET', $url . '?locale=en')->toArray();
        self::assertNull($hidden['references'][0]['asset']);
        self::assertSame([], $hidden['releasableBy']);
        self::assertSame(404, $client->request('GET', $url . '?locale=de')->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/admin/content/' . Uuid::v7()->toRfc4122() . '/publication-check')->getStatusCode());
        self::assertSame($before, TableSnapshot::table(self::db(), 'blog_post'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM content_language_state'));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT version FROM media_asset WHERE id = ?', [$image->id]));
        self::signInAs($client, self::staff('references-contact@example.invalid', profiles: [Profile::Contact]));
        self::assertSame(403, $client->request('GET', $url)->getStatusCode());
    }

    public function testReadyUnreleasedBlockImagesSaveAsDraftAndOnlyPublicationRequiresRelease(): void
    {
        $client = $this->editor();
        $image = $this->readyImage();
        $body = $this->body($image->id, $image->id);
        $body['kind'] = 'page';
        $body['translations'][0]['bodyMarkdown'] = '';
        $body['blocks'] = [['type' => 'image', 'shared' => ['media' => $image->id], 'translations' => ['en' => ['alt' => 'Mountain']]]];
        $created = $this->send($client, 'POST', '/api/admin/blog/posts', $body);
        self::assertSame(201, $created->getStatusCode(), $created->getContent(false));
        $post = $created->toArray();
        $url = '/api/admin/blog/posts/' . $post['id'];
        self::assertSame(200, $this->send($client, 'PUT', $url, [...$body, 'version' => 1])->getStatusCode());
        $check = $client->request('GET', '/api/admin/content/' . $post['id'] . '/publication-check')->toArray();
        self::assertContains(['place' => 'block', 'locale' => 'en'], $check['references'][0]['usedIn']);
        $refused = $this->send($client, 'POST', $url . '/publish');
        self::assertSame(422, $refused->getStatusCode());
        self::assertContains(['field' => 'blocks.en.' . $image->id, 'code' => 'invalid'], $refused->toArray(false)['violations']);
        self::assertCount(1, $refused->toArray(false)['references']);
        $stateUrl = '/api/admin/content/' . $post['id'] . '/languages/en/state';
        self::assertSame(200, $this->send($client, 'POST', $stateUrl, ['to' => 'published', 'releaseMedia' => $this->items($image)])->getStatusCode());
        // A later save of a public page remains a working copy; withdrawing it accepts unreleased media too.
        $other = $this->readyImage();
        $body['teaserMediaId'] = $other->id;
        $body['blocks'][0]['shared']['media'] = $other->id;
        self::assertSame(200, $this->send($client, 'PUT', $url, [...$body, 'version' => 2])->getStatusCode());
        self::assertSame(200, $this->send($client, 'POST', $stateUrl, ['to' => 'draft'])->getStatusCode());

        foreach ([Uuid::v7()->toRfc4122(), $this->processingImage()] as $unavailable) {
            $body['blocks'][0]['shared']['media'] = $unavailable;
            $invalid = $this->send($client, 'PUT', $url, [...$body, 'version' => 3]);
            self::assertSame(422, $invalid->getStatusCode());
            self::assertSame('invalid_media', $invalid->toArray(false)['violations'][0]['code']);
        }
    }

    public function testAnUnlistedImageAddedAfterSchedulingRollsBackEvenSuccessfulPlannedReleases(): void
    {
        $client = $this->editor();
        $image = $this->readyImage();
        $other = $this->readyImage();
        $body = $this->body($image->id, $image->id);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $at = self::getContainer()->get(Clock::class)->now()->modify('+1 hour')->format(DATE_ATOM);
        $stateUrl = '/api/admin/content/' . $post['id'] . '/languages/en/state';
        self::assertSame(200, $this->send($client, 'POST', $stateUrl, ['to' => 'scheduled', 'publishAt' => $at, 'releaseMedia' => $this->items($image)])->getStatusCode());
        $body['teaserMediaId'] = $other->id;
        self::assertSame(200, $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => 1])->getStatusCode());
        $this->due($post['id']);
        self::assertSame(0, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());
        self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));
        self::assertSame('invalid', self::db()->fetchOne('SELECT publish_failure FROM content_language_state WHERE content_id = ?', [$post['id']]));
        self::assertSame(404, $client->request('GET', '/api/blog/posts/en/' . $body['translations'][0]['slug'])->getStatusCode());
    }

    public function testScheduledLanguageWithoutAReleasePlanRechecksReadinessAtPromotion(): void
    {
        $client = $this->editor();
        $image = $this->readyImage();
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/media/' . $image->id . '/release', ['version' => 1, 'released' => true])->getStatusCode());
        $body = $this->body($image->id, $image->id);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $at = self::getContainer()->get(Clock::class)->now()->modify('+1 hour')->format(DATE_ATOM);
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'scheduled', 'publishAt' => $at])->getStatusCode());
        self::assertNull(self::db()->fetchOne('SELECT release_plan FROM content_language_state WHERE content_id = ?', [$post['id']]));
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/media/' . $image->id . '/release', ['version' => 2, 'released' => false])->getStatusCode());
        $this->due($post['id']);
        self::assertSame(0, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());
        self::assertSame(['state' => 'draft', 'publish_failure' => 'invalid'], self::db()->fetchAssociative('SELECT state, publish_failure FROM content_language_state WHERE content_id = ?', [$post['id']]));
    }

    public function testPreflightIsBoundedStableAndOmitsImagesThatHaveBeenReleased(): void
    {
        $client = $this->editor();
        $image = $this->readyImage();
        $body = $this->body($image->id, $image->id);
        $ids = array_map(static fn (): string => Uuid::v7()->toRfc4122(), range(1, 201));
        $body['translations'][0]['bodyMarkdown'] = implode("\n\n", array_map(static fn (string $id): string => "```bx-image\n" . json_encode(['id' => $id], JSON_THROW_ON_ERROR) . "\n```", $ids));
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/media/' . $image->id . '/release', ['version' => 1, 'released' => true])->getStatusCode());
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $url = '/api/admin/content/' . $post['id'] . '/publication-check';
        $check = $client->request('GET', $url)->toArray();
        self::assertTrue($check['truncated']);
        self::assertCount(200, $check['references']);
        sort($ids);
        self::assertSame(array_slice($ids, 0, 200), array_column($check['references'], 'id'));
        self::assertSame($check, $client->request('GET', $url)->toArray());
        self::assertNull($check['references'][0]['asset']);
        self::assertSame('missing', $check['references'][0]['state']);
        $stateUrl = '/api/admin/content/' . $post['id'] . '/languages/en/state';
        $items = array_map(static fn (string $id): array => ['id' => $id, 'version' => 1], array_slice($ids, 0, 200));
        $large = $this->send($client, 'POST', $stateUrl, ['to' => 'published', 'releaseMedia' => $items]);
        self::assertSame(422, $large->getStatusCode());
        self::assertCount(200, $large->toArray(false)['violations']);
        $oversize = $client->request('POST', '/api/admin/blog/posts/' . $post['id'] . '/publish', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => str_repeat(' ', 32769)]);
        self::assertSame(413, $oversize->getStatusCode());
    }

    public function testManagedPreflightUsesDraftSnapshotsAndOnlyLanguagesTheActionPublishes(): void
    {
        $client = $this->editor();
        $english = $this->readyImage();
        $german = $this->readyImage();
        $replacement = $this->readyImage();
        $body = $this->body($english->id, $english->id);
        $body['teaserMediaId'] = null;
        $de = $this->body($german->id, $german->id)['translations'][0];
        $de['locale'] = 'de';
        $body['translations'][] = $de;
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'published', 'releaseMedia' => $this->items($english)])->getStatusCode());
        $body['translations'][0]['bodyMarkdown'] = $this->body($replacement->id, $replacement->id)['translations'][0]['bodyMarkdown'];
        self::assertSame(200, $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => 1])->getStatusCode());
        $url = '/api/admin/content/' . $post['id'] . '/publication-check';
        $all = $client->request('GET', $url)->toArray()['references'];
        self::assertSame([$german->id], array_column($all, 'id'));
        self::assertSame([$replacement->id], array_column($client->request('GET', $url . '?locale=en')->toArray()['references'], 'id'));
        $refused = $this->send($client, 'POST', '/api/admin/blog/posts/' . $post['id'] . '/publish');
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame($all, $refused->toArray(false)['references']);
    }

    public function testUnrelatedImagesAreRejectedByEveryPublicationWrite(): void
    {
        $client = $this->editor();
        $image = $this->readyImage();
        $other = $this->readyImage();
        $body = $this->body($image->id, $image->id);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();

        foreach (['publish', 'put', 'published', 'scheduled'] as $mode) {
            $response = match ($mode) {
                'publish' => $this->send($client, 'POST', '/api/admin/blog/posts/' . $post['id'] . '/publish', ['releaseMedia' => $this->items($image, $other)]),
                'put'     => $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => 1, 'status' => 'published', 'publishedAt' => '2000-01-01T00:00:00Z', 'releaseMedia' => $this->items($image, $other)]),
                default   => $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => $mode, 'publishAt' => 'scheduled' === $mode ? '2099-01-01T00:00:00Z' : null, 'releaseMedia' => $this->items($image, $other)]),
            };
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
            self::assertSame([['field' => 'releaseMedia.' . $other->id, 'code' => 'not_referenced']], $response->toArray(false)['violations']);
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM content_language_state'));
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset WHERE released_profile IS NOT NULL'));
        }
    }

    public function testManagedPutCannotReleaseDraftLanguageImagesAndStillSavesDraftsWithoutReadiness(): void
    {
        $client = $this->editor();
        $en = $this->readyImage();
        $de = $this->readyImage();
        $body = $this->body($en->id, $en->id);
        $body['teaserMediaId'] = null;
        $german = $this->body($de->id, $de->id)['translations'][0];
        $german['locale'] = 'de';
        $body['translations'][] = $german;
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'published', 'releaseMedia' => $this->items($en)])->getStatusCode());
        $before = TableSnapshot::table(self::db(), 'content_language_state');
        $url = '/api/admin/blog/posts/' . $post['id'];
        $response = $this->send($client, 'PUT', $url, [...$body, 'version' => 1, 'status' => 'published', 'releaseMedia' => $this->items($de)]);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'releaseMedia', 'code' => 'unexpected']], $response->toArray(false)['violations']);
        self::assertSame($before, TableSnapshot::table(self::db(), 'content_language_state'));
        self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$de->id]));
        self::assertSame(200, $this->send($client, 'PUT', $url, [...$body, 'version' => 1])->getStatusCode());
    }

    public function testPromotionUsesOnlyTheCurrentDraftReferencesAndDoesNotPinMetadataVersions(): void
    {
        $client = $this->editor();

        foreach (['released-replacement', 'unplanned-replacement', 'planned-replacement'] as $mode) {
            $x = $this->readyImage();
            $replacement = $this->readyImage();
            $body = $this->body($x->id, $x->id);
            $plan = $this->items($x);

            if ('released-replacement' === $mode) {
                self::assertSame(200, $this->send($client, 'POST', '/api/admin/media/' . $replacement->id . '/release', ['version' => 1, 'released' => true])->getStatusCode());
            } elseif ('planned-replacement' === $mode) {
                // Both are referenced initially, then X disappears entirely from the draft being published.
                $body['teaserMediaId'] = $replacement->id;
                $plan = $this->items($x, $replacement);
            }
            $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
            self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'scheduled', 'publishAt' => '2099-01-01T00:00:00Z', 'releaseMedia' => $plan])->getStatusCode());
            $body['teaserMediaId'] = $replacement->id;
            $body['translations'][0]['bodyMarkdown'] = $this->body($replacement->id, $replacement->id)['translations'][0]['bodyMarkdown'];
            self::assertSame(200, $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => 1])->getStatusCode());
            self::db()->executeStatement('UPDATE media_asset SET alt = ?, version = version + 1 WHERE id = ?', ['{"en":"Updated after scheduling"}', $replacement->id]);
            $this->due($post['id']);
            $storage = self::getContainer()->get(\Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface::class);
            $storage->setToken(null);
            self::assertNull($storage->getToken());
            self::assertSame('unplanned-replacement' === $mode ? 0 : 1, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());
            self::assertNull($storage->getToken());
            self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$x->id]));
            self::assertSame('unplanned-replacement' === $mode ? ['state' => 'draft', 'publish_failure' => 'invalid'] : ['state' => 'published', 'publish_failure' => null], self::db()->fetchAssociative('SELECT state, publish_failure FROM content_language_state WHERE content_id = ?', [$post['id']]));
            self::assertSame('unplanned-replacement' === $mode ? 404 : 200, $client->request('GET', '/api/blog/posts/en/' . $body['translations'][0]['slug'])->getStatusCode());

            if ('unplanned-replacement' === $mode) {
                self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$replacement->id]));
            } elseif ('planned-replacement' === $mode) {
                $evidence = json_decode(self::db()->fetchOne('SELECT release_evidence FROM media_asset WHERE id = ?', [$replacement->id]), true, flags: JSON_THROW_ON_ERROR);
                self::assertSame('scheduled', $evidence['decision']['approval']);
                self::assertSame(2, $evidence['decision']['assetVersion']);
            }
        }
    }

    public function testLegacyScheduleScopesEachPlanAndWithdrawingOneLanguageCannotReleaseItsImages(): void
    {
        $client = $this->editor();
        $en = $this->readyImage();
        $de = $this->readyImage();
        $body = $this->body($en->id, $en->id);
        $body['teaserMediaId'] = null;
        $german = $this->body($de->id, $de->id)['translations'][0];
        $german['locale'] = 'de';
        $body['translations'][] = $german;
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        $foreignLanguage = $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'scheduled', 'publishAt' => '2099-01-01T00:00:00Z', 'releaseMedia' => $this->items($en, $de)]);
        self::assertSame(422, $foreignLanguage->getStatusCode());
        self::assertSame([['field' => 'releaseMedia.' . $de->id, 'code' => 'not_referenced']], $foreignLanguage->toArray(false)['violations']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM content_language_state'));
        $response = $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => 1, 'status' => 'published', 'publishedAt' => '2099-01-01T00:00:00Z', 'releaseMedia' => $this->items($en, $de)]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

        foreach (['en' => $en->id, 'de' => $de->id] as $locale => $id) {
            $plan = json_decode(self::db()->fetchOne('SELECT release_plan FROM content_language_state WHERE content_id = ? AND locale = ?', [$post['id'], $locale]), true, flags: JSON_THROW_ON_ERROR);
            self::assertSame([$id], $plan['ids']);
        }
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/de/state', ['to' => 'draft'])->getStatusCode());
        $this->due($post['id']);
        self::assertSame(1, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());
        self::assertNotNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$en->id]));
        self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$de->id]));
    }

    public function testPromotionWithoutPendingReleasesDoesNotRequireTheRevokedMediaPermission(): void
    {
        $client = $this->editor();
        $released = $this->readyImage();
        $removed = $this->readyImage();
        $body = $this->body($released->id, $removed->id);
        $post = $this->send($client, 'POST', '/api/admin/blog/posts', $body)->toArray();
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'scheduled', 'publishAt' => '2099-01-01T00:00:00Z', 'releaseMedia' => $this->items($released, $removed)])->getStatusCode());
        self::assertSame(200, $this->send($client, 'POST', '/api/admin/media/' . $released->id . '/release', ['version' => 1, 'released' => true])->getStatusCode());
        $evidence = self::db()->fetchOne('SELECT release_evidence FROM media_asset WHERE id = ?', [$released->id]);
        $body['translations'][0]['bodyMarkdown'] = 'The image is no longer referenced.';
        self::assertSame(200, $this->send($client, 'PUT', '/api/admin/blog/posts/' . $post['id'], [...$body, 'version' => 1])->getStatusCode());
        self::getContainer()->get(BlogPermissions::class)->mediaPublish = false;
        $this->due($post['id']);
        self::getContainer()->get(\Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface::class)->setToken(null);

        self::assertSame(1, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());
        self::assertSame(['state' => 'published', 'publish_failure' => null], self::db()->fetchAssociative('SELECT state, publish_failure FROM content_language_state WHERE content_id = ?', [$post['id']]));
        self::assertSame($evidence, self::db()->fetchOne('SELECT release_evidence FROM media_asset WHERE id = ?', [$released->id]));
        self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$removed->id]));
        self::assertSame(200, $client->request('GET', '/api/blog/posts/en/' . $body['translations'][0]['slug'])->getStatusCode());
    }

    public function testPromotionRechecksTheSchedulingAccountsExistenceStatusAndBothPermissions(): void
    {
        $client = $this->editor();
        $actor = self::db()->fetchOne('SELECT id FROM app_user WHERE email = ?', ['references@example.invalid']);

        foreach (['media', 'content', 'disabled', 'deleted'] as $reason) {
            $image = $this->readyImage();
            $post = $this->send($client, 'POST', '/api/admin/blog/posts', $this->body($image->id, $image->id))->toArray();
            self::assertSame(200, $this->send($client, 'POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['to' => 'scheduled', 'publishAt' => '2099-01-01T00:00:00Z', 'releaseMedia' => $this->items($image)])->getStatusCode());
            $permissions = self::getContainer()->get(BlogPermissions::class);
            $permissions->mediaPublish = 'media' !== $reason;
            $permissions->publish = 'content' !== $reason;

            if ('disabled' === $reason) {
                self::db()->update('app_user', ['status' => 'deactivated'], ['id' => $actor]);
            } elseif ('deleted' === $reason) {
                self::db()->delete('app_user', ['id' => $actor]);
            }
            $this->due($post['id']);
            self::getContainer()->get(\Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface::class)->setToken(null);
            self::assertSame(0, self::getContainer()->get(ChangeLanguageState::class)->promoteDue());
            self::assertNull(self::db()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));
            self::assertSame(['state' => 'draft', 'publish_failure' => 'release_not_permitted'], self::db()->fetchAssociative('SELECT state, publish_failure FROM content_language_state WHERE content_id = ?', [$post['id']]));
            $permissions->mediaPublish = $permissions->publish = true;

            if ('disabled' === $reason) {
                self::db()->update('app_user', ['status' => 'active'], ['id' => $actor]);
            }
        }
    }

    private function processingImage(): string
    {
        $image = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($image);
        $em->flush();

        return $image->id;
    }

    private function editor(): Client
    {
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\NavigationSeeder::class)->seed();
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::signInAs($client, self::staff('references@example.invalid', profiles: [Profile::Editorial]));

        return $client;
    }

    /** @return array<string, mixed> */
    private function body(string $teaser, string $body): array
    {
        return ['status' => 'draft', 'teaserMediaId' => $teaser, 'translations' => [['locale' => 'en', 'title' => 'Publication', 'slug' => 'publication-' . bin2hex(random_bytes(5)), 'excerpt' => '', 'bodyMarkdown' => "```bx-image\n" . json_encode(['id' => $body], JSON_THROW_ON_ERROR) . "\n```"]]];
    }

    /** @return list<array{id: string, version: int}> */
    private function items(MediaAsset ...$images): array
    {
        return array_values(array_map(static fn (MediaAsset $image): array => ['id' => $image->id, 'version' => $image->version], $images));
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $path, array $body = []): ResponseInterface
    {
        return $client->request($method, $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode((object) $body, JSON_THROW_ON_ERROR)]);
    }

    private function due(string $id): void
    {
        self::db()->update('content_language_state', ['publish_at' => self::getContainer()->get(Clock::class)->now()->modify('-1 second')->format('Y-m-d H:i:s')], ['content_id' => $id]);
    }
}
