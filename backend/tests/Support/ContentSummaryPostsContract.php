<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Application\PublicLanguages;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Application\WriteBlog;
use App\Core\Blog\Infrastructure\EditorialPageContent;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Application\ContentDashboard;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\ReadContent;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Core\Site\Presentation\Api\ContentSummaryState;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/** Shared fixtures and access checks for the model-specific Posts lists. */
abstract class ContentSummaryPostsContract extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testUnauthorizedSummaryLeaksNoPrivatePostAndDoesNotWrite(): void
    {
        $client = $this->summaryClient();
        $id = $this->canary($client);
        $before = $this->storedPosts();

        foreach ([Profile::Contact, null] as $profile) {
            self::ensureKernelShutdown();
            $reader = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
            $reader->disableReboot();

            if ($profile instanceof Profile) {
                self::signInAs($reader, self::staff('summary-contact@example.invalid', profiles: [$profile]));
            }
            $response = $reader->request('GET', '/api/admin/content-summary');
            self::assertSame($profile instanceof Profile ? 403 : 401, $response->getStatusCode());
            self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
            self::assertStringNotContainsString('private-summary-canary', $response->getContent(false));
            self::assertStringNotContainsString($id, $response->getContent(false));
            self::assertSame([], array_intersect(['pages', 'posts', 'recent', 'truncated'], array_keys($response->toArray(false))));
            self::assertSame($before, $this->storedPosts());
        }
    }

    /** @return array{ContentSummaryState, ReadContent} */
    protected function cappedSummary(): array
    {
        $container = self::getContainer();
        $index = new EditorialPageContent($container->get(ReadBlog::class), $container->get(WriteBlog::class), $container->get(BlogRepository::class), $container->get(Clock::class), $container->get(PublicBlocks::class), $container->get(PublicLanguages::class), $container->get(TaxonomyRepository::class), $container->get(LanguageStateStore::class), 2);
        $read = new ReadContent($index, $container->get(PageStore::class), $container->get(PageRoutes::class), $container->get(NavigationRoots::class), $container->get(NavigationStore::class), $container->get(Trees::class), $container->get(AuthorizationCheckerInterface::class));
        $provider = new ContentSummaryState($read, $container->get(AuthorizationCheckerInterface::class), $container->get(ContentDashboard::class));
        self::assertTrue($index->index('', null, null)['truncated']);

        return [$provider, $read];
    }

    protected function canary(Client $client): string
    {
        return $this->post($client, 'private-summary-canary')['id'];
    }

    protected function summaryClient(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        $client->disableReboot();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff('summary-editor@example.invalid'));

        return $client;
    }

    /** @return array<string, mixed> */
    protected function post(Client $client, string $title, string $status = 'draft', string $kind = 'post'): array
    {
        $response = $client->request('POST', '/api/admin/blog/posts', ['json' => ['kind' => $kind, 'status' => $status, 'publishedAt' => '2020-01-01T00:00:00Z', 'translations' => [['locale' => 'en', 'title' => $title, 'slug' => $title, 'excerpt' => 'Summary teaser.', 'bodyMarkdown' => 'Private summary body.']]]]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @return array<string, list<array<string, mixed>>> */
    protected function storedPosts(): array
    {
        return [
            'posts'        => self::db()->fetchAllAssociative('SELECT * FROM blog_post ORDER BY id'),
            'translations' => self::db()->fetchAllAssociative('SELECT * FROM blog_post_translation ORDER BY post_id, locale'),
        ];
    }
}
