<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BlogPermissions;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;

/**
 * #1180: the per-language states of blog posts (kind post) through the same service as pages. The blog list, detail,
 * feed and sitemap read the published language states (R-32-34); a language that is not public never leaks a title or
 * a slug (R-32-66), the list total counts only public rows (N2) and the live slug of a language that is not public is
 * no address (N3).
 */
#[Group('critical')]
final class PostLanguageStatesApiTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testTransitionsOfAPostAnswer200403And422(): void
    {
        $admin = $this->admin();
        $post = $this->createPost($admin, ['de', 'en']);
        $base = '/api/admin/content/' . $post['id'] . '/languages/';

        $strip = array_column($admin->request('GET', '/api/admin/content/' . $post['id'] . '/languages')->toArray()['languages'], null, 'locale');
        self::assertSame('draft', $strip['de']['state']);
        self::assertSame(['not_planned', 'scheduled', 'published'], $strip['de']['transitions'], 'A post offers the same transitions as a page.');

        $refused = $admin->request('POST', $base . 'de/state', ['json' => ['to' => 'absent']]);
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame('transition_not_allowed', $refused->toArray(false)['violations'][0]['code'] ?? '');
        self::assertSame(422, $admin->request('POST', $base . 'fr/state', ['json' => ['to' => 'draft']])->getStatusCode(), 'A language without text has no working copy.');
        self::assertSame(409, $admin->request('POST', $base . 'de/state', ['json' => ['to' => 'published', 'version' => 99]])->getStatusCode());

        $editor = $this->client(Profile::Editorial);
        $editor->getKernelBrowser()->disableReboot();
        $this->grant(publish: false);
        self::assertSame(403, $editor->request('POST', $base . 'de/state', ['json' => ['to' => 'published']])->getStatusCode());
        $this->grant(manage: false);
        self::assertSame(403, $editor->request('POST', $base . 'pl/state', ['json' => ['to' => 'not_planned']])->getStatusCode());
        $this->grant();

        self::assertSame('published', array_column($admin->request('POST', $base . 'de/state', ['json' => ['to' => 'published']])->toArray()['languages'], 'state', 'locale')['de']);
        $anonymous = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        self::assertSame(401, $anonymous->request('POST', $base . 'de/state', ['json' => ['to' => 'draft']])->getStatusCode());
    }

    public function testAPublishedPostSlugStaysReservedUntilTheRenameIsPublished(): void
    {
        $client = $this->admin();
        $post = $this->createPost($client, ['en']);
        self::assertSame(200, $client->request('POST', '/api/admin/content/' . $post['id'] . '/languages/en/state', ['json' => ['to' => 'published']])->getStatusCode());
        $old = $post['slugs']['en'];
        $this->edit($client, $post, 'en', 'Renamed', 'renamed-' . $post['suffix']);

        $other = $this->createPost($client, ['en']);
        $current = $client->request('GET', '/api/admin/blog/posts/' . $other['id'])->toArray();
        $rows = array_map(static fn (array $t): array => [...$t, 'slug' => $old], $current['translations']);
        $response = $client->request('PUT', '/api/admin/blog/posts/' . $other['id'], ['json' => ['status' => $current['status'], 'publishedAt' => $current['publishedAt'], 'version' => $current['version'], 'categoryIds' => [], 'translations' => $rows]]);
        self::assertSame(422, $response->getStatusCode(), 'The public slug of a post is still reserved by its published snapshot.');
    }

    public function testALegacyPublishedPostKeepsGermanAndEnglishWhenFrenchIsNotPlanned(): void
    {
        $admin = $this->admin();
        $post = $this->createPost($admin, ['de', 'en'], 'published');
        $public = $this->publicClient();
        $read = fn (): array => [$this->everything($public, $post, ['de', 'en'])];
        $before = $read();
        self::assertStringContainsString($post['slugs']['de'], $before[0]['de']['list'] . $before[0]['de']['detail']);

        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM content_language_state WHERE content_id = ?', [$post['id']]));
        $this->state($admin, $post, 'fr', 'not_planned');
        self::assertSame($before, $read(), 'German and English render unchanged: list, detail, feed and sitemap.');
        self::assertSame(404, $public->request('GET', '/api/blog/posts/fr/' . $post['slugs']['fr'])->getStatusCode());
        self::assertSame(404, $public->request('GET', '/api/blog/posts/fr/never-existed-' . $post['suffix'])->getStatusCode());
    }

    public function testListDetailFeedAndSitemapReadThePublishedLanguagesOnly(): void
    {
        $admin = $this->admin();
        $post = $this->createPost($admin, ['de', 'en', 'fr', 'pl']);
        $public = $this->publicClient();
        $this->state($admin, $post, 'de', 'published');
        $this->state($admin, $post, 'en', 'published');
        $this->state($admin, $post, 'pl', 'not_planned');
        // FR stays a draft: it has text and a live slug but is not public.

        foreach (['fr', 'pl'] as $locale) {
            $list = $public->request('GET', '/api/blog/posts?locale=' . $locale)->toArray();
            self::assertSame([], $list['items'], $locale);
            self::assertSame(0, $list['total'], 'N2: the total of ' . $locale . ' counts no language that is not public.');
            self::assertSame(0, $list['pages']);
            self::assertSame(404, $public->request('GET', '/api/blog/posts/' . $locale . '/' . $post['slugs'][$locale])->getStatusCode());
            self::assertSame([], $this->read()->feed($locale)['items'], 'The feed of ' . $locale . ' lists no language that is not public.');
        }
        $de = $public->request('GET', '/api/blog/posts?locale=de')->toArray();
        self::assertSame(1, $de['total']);
        self::assertSame($post['slugs']['de'], $de['items'][0]['slug']);
        $detail = $public->request('GET', '/api/blog/posts/de/' . $post['slugs']['de'])->toArray();
        self::assertSame(['de', 'en'], array_column($detail['alternates'], 'locale'));
        self::assertSame(['/en/blog/' . $post['slugs']['en']], array_map(static fn (array $i): string => substr($i['url'], (int) strpos($i['url'], '/en/')), $this->read()->feed('en')['items']));

        $sitemap = json_encode($this->read()->sitemap(), \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_SLASHES);
        self::assertStringContainsString('/de/blog/' . $post['slugs']['de'], $sitemap);
        self::assertStringContainsString('/en/blog/' . $post['slugs']['en'], $sitemap);
        self::assertStringNotContainsString($post['slugs']['fr'], $sitemap);
        self::assertStringNotContainsString($post['slugs']['pl'], $sitemap);
    }

    public function testADraftOrAnUnpublishedLanguageLeaksNeitherTitleNorSlugAndTheLiveSlugIsNoAddress(): void
    {
        $admin = $this->admin();
        $post = $this->createPost($admin, ['de', 'en', 'fr', 'pl']);
        $public = $this->publicClient();
        $this->state($admin, $post, 'de', 'published');
        $this->state($admin, $post, 'en', 'published');
        $this->state($admin, $post, 'pl', 'not_planned');

        // N3: a new working copy of a published language changes the live row; the public URL stays the published one.
        $this->edit($admin, $post, 'de', 'Secret draft title ' . $post['suffix'], 'live-de-' . $post['suffix']);
        self::assertStringNotContainsString('live-de-', json_encode($this->read()->sitemap(), \JSON_THROW_ON_ERROR));
        $oldTitle = 'Title de ' . $post['suffix'];
        $published = $public->request('GET', '/api/blog/posts/de/' . $post['slugs']['de']);
        self::assertSame(200, $published->getStatusCode());
        self::assertSame($oldTitle, $published->toArray()['title']);
        $unpublishedAddress = $public->request('GET', '/api/blog/posts/de/live-de-' . $post['suffix']);
        self::assertSame(404, $unpublishedAddress->getStatusCode(), 'N3: the live slug of an unpublished working copy is no address.');

        $this->state($admin, $post, 'de', 'published');
        self::assertSame(200, $public->request('GET', '/api/blog/posts/de/live-de-' . $post['suffix'])->getStatusCode(), 'Publishing moves the address.');
        self::assertSame(['/de/blog/live-de-' . $post['suffix']], array_column(array_filter($this->read()->sitemap(), static fn (array $e): bool => 'de' === $e['locale']), 'path'), 'The sitemap names the published slug.');
        $previous = $public->request('GET', '/api/blog/posts/de/' . $post['slugs']['de']);
        self::assertSame(301, $previous->getStatusCode());
        self::assertSame('/api/blog/posts/de/live-de-' . $post['suffix'], $previous->getHeaders(false)['location'][0]);
        $this->edit($admin, $post, 'de', 'Newer secret ' . $post['suffix'], 'newer-de-' . $post['suffix']);

        $bodies = [];

        foreach (['de', 'en', 'fr', 'pl'] as $locale) {
            $bodies[] = $public->request('GET', '/api/blog/posts?locale=' . $locale)->getContent(false);
            $bodies[] = json_encode($this->read()->feed($locale), \JSON_THROW_ON_ERROR);

            foreach ($post['slugs'] + ['newer' => 'newer-de-' . $post['suffix']] as $slug) {
                $bodies[] = $public->request('GET', '/api/blog/posts/' . $locale . '/' . $slug)->getContent(false);
            }
        }
        $bodies[] = json_encode($this->read()->sitemap(), \JSON_THROW_ON_ERROR);
        $all = implode("\n", $bodies);

        foreach (['Newer secret', 'newer-de-', 'Title fr ' . $post['suffix'], $post['slugs']['fr'], 'Title pl ' . $post['suffix'], $post['slugs']['pl']] as $needle) {
            self::assertStringNotContainsString($needle, $all, 'No leak of "' . $needle . '".');
        }
        self::assertStringContainsString('live-de-' . $post['suffix'], $all);
        self::assertStringContainsString('Secret draft title', $all, 'The published title is public.');
    }

    /**
     * What the public sees of the given languages: list, detail and feed per locale and the sitemap.
     *
     * @param array{id: string, suffix: string, slugs: array<string, string>} $post
     * @param list<string>                                                    $locales
     *
     * @return array<string, mixed>
     */
    private function everything(Client $public, array $post, array $locales): array
    {
        $out = [];

        foreach ($locales as $locale) {
            $out[$locale] = [
                'list'   => $public->request('GET', '/api/blog/posts?locale=' . $locale)->getContent(),
                'detail' => $public->request('GET', '/api/blog/posts/' . $locale . '/' . $post['slugs'][$locale])->getContent(),
                'feed'   => json_encode($this->read()->feed($locale), \JSON_THROW_ON_ERROR),
            ];
        }
        $out['sitemap'] = json_encode($this->read()->sitemap(), \JSON_THROW_ON_ERROR);

        return $out;
    }

    /** The feed and sitemap projections of the blog read model (the HTTP feed and sitemap list Pages). */
    private function read(): ReadBlog
    {
        return self::getContainer()->get(ReadBlog::class);
    }

    private function publicClient(): Client
    {
        return self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
    }

    /** @param array{id: string, suffix: string, slugs: array<string, string>} $post */
    private function state(Client $client, array $post, string $locale, string $to): void
    {
        $response = $client->request('POST', '/api/admin/content/' . $post['id'] . '/languages/' . $locale . '/state', ['json' => ['to' => $to]]);
        self::assertSame(200, $response->getStatusCode(), $locale . ' to ' . $to . ': ' . $response->getContent(false));
    }

    /** Saves a new working copy of one language (a content save is "save draft").
     * @param array{id: string, suffix: string, slugs: array<string, string>} $post */
    private function edit(Client $client, array $post, string $locale, string $title, string $slug): void
    {
        $current = $client->request('GET', '/api/admin/blog/posts/' . $post['id'])->toArray();
        $rows = array_map(static fn (array $t): array => $t['locale'] === $locale ? [...$t, 'title' => $title, 'slug' => $slug] : $t, $current['translations']);
        $response = $client->request('PUT', '/api/admin/blog/posts/' . $post['id'], ['json' => ['status' => $current['status'], 'publishedAt' => $current['publishedAt'], 'version' => $current['version'], 'categoryIds' => [], 'translations' => $rows]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
    }

    /**
     * A post (kind post) in the given languages; `published` puts it on the legacy model as published one hour ago.
     *
     * @param list<string> $locales
     *
     * @return array{id: string, suffix: string, slugs: array<string, string>}
     */
    private function createPost(Client $client, array $locales, string $status = 'draft'): array
    {
        $suffix = 'x' . bin2hex(random_bytes(4)); // digits alone could read as a telephone number
        $translations = $slugs = [];

        foreach ($locales as $locale) {
            $slugs[$locale] = 'p-' . $locale . '-' . $suffix;
            $translations[] = ['locale' => $locale, 'title' => 'Title ' . $locale . ' ' . $suffix, 'slug' => $slugs[$locale], 'excerpt' => 'Teaser ' . $locale, 'bodyMarkdown' => 'Body ' . $locale];
        }
        $published = 'published' === $status ? self::getContainer()->get(Clock::class)->now()->modify('-1 hour')->format(\DATE_ATOM) : null;
        $response = $client->request('POST', '/api/admin/blog/posts', ['json' => ['status' => $status, 'publishedAt' => $published, 'categoryIds' => [], 'translations' => $translations]]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));
        self::assertSame('post', $response->toArray()['kind']);

        return ['id' => $response->toArray()['id'], 'suffix' => $suffix, 'slugs' => $slugs + ['fr' => 'p-fr-' . $suffix, 'pl' => 'p-pl-' . $suffix]];
    }

    private function grant(bool $publish = true, bool $manage = true): void
    {
        $permissions = self::getContainer()->get(BlogPermissions::class);
        $permissions->publish = $publish;
        $permissions->manage = $manage;
    }

    private function admin(): Client
    {
        return $this->client(Profile::Admin);
    }

    private function client(Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\NavigationSeeder::class)->seed();
        self::signInAs($client, self::staff($profile->name . '-' . bin2hex(random_bytes(3)) . '@example.org', profiles: [$profile]));

        return $client;
    }
}
