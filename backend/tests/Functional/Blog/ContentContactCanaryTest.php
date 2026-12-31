<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\ManagedPageFixtures;
use App\Tests\Support\MaskedParts;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Uid\Uuid;

/** R-95-05a: editorial canaries on every public projection used by SSR, transfer state, SEO and feeds. */
#[Group('critical')]
final class ContentContactCanaryTest extends ApiTestCase
{
    use ManagedPageFixtures;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testPublishedPagePostAndBlockContactsNeverLeaveAsPlainValues(): void
    {
        $email = 'canary-content-7f3a@example.invalid';
        $phone = '+49 211 7654321';
        $text = "Reach $email or $phone";
        $htmlText = '<div class="bx-post-gallery">Raw <b>' . $email . '</b> or <span>' . $phone . '</span>'
            . '<a href="mailto:' . $email . '">Write</a><a href="tel:+492117654321">Call</a>'
            . '<img src="/media/canary.webp" alt="' . $email . '" title="' . $phone . '" aria-label="' . $email . '"></div>';
        $markdown = $text . "\n\n" . $htmlText;
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        $client->disableReboot();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $this->fixtureListing();
        self::signInAs($client, self::staff('content-canary-editor@example.invalid'));

        foreach (['page', 'post'] as $kind) {
            $response = $client->request('POST', '/api/admin/blog/posts', ['json' => [
                'kind'         => $kind, 'status' => 'published', 'publishedAt' => '2031-03-01T10:00:00Z', 'categoryIds' => [Term::DEFAULT_ID],
                'translations' => [['locale' => 'en', 'title' => 'Contact canary ' . $kind . ': ' . $text, 'slug' => 'contact-canary-' . $kind, 'excerpt' => $text, 'seoTitle' => $text, 'metaDescription' => $text, 'bodyMarkdown' => $markdown]],
                ...('page' === $kind ? ['blocks' => [['type' => 'text', 'translations' => ['en' => ['body' => $markdown]]], ['type' => 'cta', 'translations' => ['en' => ['heading' => $text, 'label' => 'Call ' . $phone, 'href' => '/en/contact']]]]] : []),
            ]]);
            self::assertSame(201, $response->getStatusCode(), $response->getContent(false));
            $id = $response->toArray()['id'];
            $this->fixtureContentPage($id, showInMenu: true);
            $admin = $client->request('GET', '/api/admin/blog/posts/' . $id)->getContent();
            self::assertStringContainsString($email, $admin);
            self::assertStringContainsString($phone, $admin);
        }
        $this->seedCanaryLabels($text);

        // Both APIs feed the same public SSR components. SEO/JSON-LD use `seo` and `excerpt`, search uses cards.
        $base = '/api/pages/en/contact-canary-group/blog';
        $channels = [$base . '/contact-canary-page', $base . '/contact-canary-post', $base, '/api/pages/en/contact-canary-group', '/api/navigation', '/api/blog/posts/en/contact-canary-post', '/api/blog/posts?locale=en&search=canary', '/api/blog/feed/en?category=contact-canary-group/blog', '/api/blog/sitemap', '/api/blog/sitemap.xml'];

        foreach ($channels as $path) {
            $response = $client->request('GET', $path);
            self::assertSame(200, $response->getStatusCode(), $path . ': ' . $response->getContent(false));
            $body = html_entity_decode($response->getContent(), \ENT_QUOTES|\ENT_HTML5, 'UTF-8');
            self::assertStringContainsString('contact-canary', $body, 'The canary fixture must be published in ' . $path);

            foreach ([$email, $phone, '+492117654321'] as $value) {
                foreach ([$value, base64_encode($value), strrev($value)] as $variant) {
                    self::assertStringNotContainsString($variant, $body, $path);
                }
            }
        }

        $page = $client->request('GET', $base . '/contact-canary-page')->toArray()['content'];

        foreach ([$page['bodyHtml'], $page['blocks'][0]['fields']['body']['html']] as $html) {
            self::assertStringNotContainsString('title=', $html);
            self::assertStringNotContainsString('alt=', $html);
            self::assertStringNotContainsString('aria-label=', $html);
            preg_match_all('/data-parts="([^"]+)"/', $html, $parts);
            self::assertSame([$email, $phone, $email, $phone, $email, '+492117654321'], array_map(static fn (string $part): string => MaskedParts::decode(explode(',', $part)), $parts[1]));
        }
        self::assertSame('Reach  or ', $page['excerpt']);
        self::assertSame('Reach  or ', $page['seo']['description']);
        self::assertSame('Reach  or ', $page['blocks'][1]['fields']['heading']);
        self::assertSame('Call ', $page['blocks'][1]['fields']['label']);
        self::assertSame('Contact canary page: Reach  or ', $page['title']);
        $group = $client->request('GET', '/api/pages/en/contact-canary-group')->toArray();
        self::assertSame('Reach  or ', $group['name']);
        self::assertSame(['Reach  or '], array_column($group['breadcrumbs'], 'name'));
        self::assertSame(['Reach  or ', 'Contact canary page: Reach  or ', 'Contact canary post: Reach  or '], array_column($group['items'], 'title'));
    }

    /** Exercise Group/card names, Listing/feed names and navigation labels independently of content titles. */
    private function seedCanaryLabels(string $text): void
    {
        $pages = self::getContainer()->get(PageStore::class);
        $listing = $this->fixtureListing();
        $trees = self::getContainer()->get(Trees::class);
        $navigation = self::getContainer()->get(NavigationStore::class);
        $pages->run(fn () => $trees->run('nav:main', function () use ($pages, $listing, $trees, $navigation, $text): void {
            $pages->fence();
            $labels = array_fill_keys(array_keys($listing->labels), $text);
            $pages->save(new ManagedPage($listing->id, $listing->ownerId, 'listing', $labels, $listing->slugs, null, $listing->members, $listing->listing, true, $listing->version + 1));
            $navigation->save(new NavigationEntry($listing->ownerId, $labels, 'managed', $listing->id));
            $group = Uuid::v7()->toRfc4122();
            $trees->insertChild('nav:main', $group);
            $navigation->save(new NavigationEntry($group, $labels, 'group', '', address: ['enabled' => true, 'slugs' => array_fill_keys(array_keys($labels), ['slug' => 'contact-canary-group', 'automatic' => false]), 'mode' => 'overview', 'depth' => 'all_levels']));
            $trees->moveSubtree('nav:main', $listing->ownerId, $group);
        }));
    }
}
