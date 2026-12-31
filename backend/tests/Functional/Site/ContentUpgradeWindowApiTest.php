<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Blog\Application\ContentModel;
use App\Core\Blog\Application\Upgrade\ContentUpgrade;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;

/**
 * #936 package 6, the compatibility window (R-32-85, decision 10): a page of an installation that still has the
 * Markdown model renders its body; after `--commit` the same public `PagePublic` serves `blocks` next to the unchanged `bodyHtml`.
 */
#[Group('critical')]
final class ContentUpgradeWindowApiTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testAdminUpgradeStateTracksStagedCommittedAndNeverBodyPagesWithoutPublicChanges(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff('upgrade-admin@example.org'));
        $suffix = 'x' . bin2hex(random_bytes(4)); // digits alone could read as a telephone number
        $state = $client->request('GET', '/api/admin/pages')->toArray();
        $content = ['status' => 'published', 'publishedAt' => '2020-01-01T00:00:00Z', 'categoryIds' => [], 'tagIds' => [], 'teaserMediaId' => null, 'translations' => [
            ['locale' => 'en', 'title' => 'Legacy ' . $suffix, 'slug' => 'legacy-' . $suffix, 'excerpt' => 'Teaser', 'bodyMarkdown' => "## Welcome\n\nLegacy **body**."],
            ['locale' => 'de', 'title' => 'Alt ' . $suffix, 'slug' => 'alt-' . $suffix, 'excerpt' => 'Teaser', 'bodyMarkdown' => 'Alter Text'],
        ]];
        $slugs = ['en' => ['slug' => 'legacy-' . $suffix, 'automatic' => false], 'de' => ['slug' => 'alt-' . $suffix, 'automatic' => false]];
        $created = $client->request('POST', '/api/admin/pages', ['json' => ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'page', 'labels' => ['en' => 'Legacy ' . $suffix, 'de' => 'Alt ' . $suffix], 'parentId' => null, 'visible' => true, 'newTab' => false, 'page' => ['slugs' => $slugs, 'members' => [], 'published' => true, 'listing' => 'blog'], 'content' => $content]]);
        self::assertSame(200, $created->getStatusCode(), $created->getContent(false));
        $page = array_find($created->toArray()['pages'], static fn (array $page): bool => ($page['slugs']['en']['slug'] ?? '') === 'legacy-' . $suffix);
        $contentId = (string) ($page['contentId'] ?? '');
        self::assertNotSame('', $contentId);
        $neverBody = $client->request('POST', '/api/admin/blog/posts', ['json' => [
            'kind'         => 'page', 'status' => 'draft', 'publishedAt' => null, 'categoryIds' => [], 'tagIds' => [], 'teaserMediaId' => null,
            'blocks'       => [['type' => 'text', 'translations' => ['en' => ['body' => 'Authored directly as blocks.']]]],
            'translations' => [['locale' => 'en', 'title' => 'No legacy body', 'slug' => 'no-body-' . $suffix, 'excerpt' => '', 'bodyMarkdown' => '']],
        ]]);
        self::assertSame(201, $neverBody->getStatusCode(), $neverBody->getContent(false));
        $neverBodyId = $neverBody->toArray()['id'];

        // An installation that had pages before the upgrade is pinned to the Markdown model by the migration.
        self::getContainer()->get(ContentModel::class)->switchTo(ContentModel::MARKDOWN);
        $upgrade = self::getContainer()->get(ContentUpgrade::class);
        $upgrade->run(true);
        $admin = $client->request('GET', '/api/admin/blog/posts/' . $contentId);
        self::assertSame(200, $admin->getStatusCode());
        self::assertStringContainsString('no-store', $admin->getHeaders()['cache-control'][0]);
        $stagedAdmin = $admin->toArray();
        self::assertTrue($stagedAdmin['blocksStaged']);
        self::assertSame("## Welcome\n\nLegacy **body**.", array_column($stagedAdmin['translations'], 'bodyMarkdown', 'locale')['en']);
        $neverBodyAdmin = $client->request('GET', '/api/admin/blog/posts/' . $neverBodyId)->toArray();
        self::assertFalse($neverBodyAdmin['blocksStaged']);
        self::assertSame('', $neverBodyAdmin['translations'][0]['bodyMarkdown']);
        self::assertCount(1, $neverBodyAdmin['blocks']);

        $staged = $client->request('GET', '/api/pages/en/legacy-' . $suffix);
        self::assertSame(200, $staged->getStatusCode(), $staged->getContent(false));
        $before = $staged->toArray()['content'];
        self::assertArrayNotHasKey('blocksStaged', $before);
        self::assertSame([], $before['blocks'], 'Staged blocks are invisible until the commit.');
        self::assertStringContainsString('Legacy <strong>body</strong>.', $before['bodyHtml']);

        $upgrade->commit();
        $committedAdmin = $client->request('GET', '/api/admin/blog/posts/' . $contentId)->toArray();
        self::assertFalse($committedAdmin['blocksStaged']);
        self::assertSame($stagedAdmin['translations'], $committedAdmin['translations'], 'The retained legacy body does not imply staged blocks.');
        $after = $client->request('GET', '/api/pages/en/legacy-' . $suffix)->toArray()['content'];
        self::assertArrayNotHasKey('blocksStaged', $after);
        self::assertSame($before['bodyHtml'], $after['bodyHtml'], 'bodyHtml stays byte-equal next to blocks for this release.');
        self::assertSame(['text'], array_column($after['blocks'], 'type'));
        self::assertStringContainsString('Legacy <strong>body</strong>.', $after['blocks'][0]['fields']['body']['html']);
        self::assertSame($before['title'], $after['title']);
        self::assertSame(['text'], array_column($client->request('GET', '/api/pages/de/alt-' . $suffix)->toArray()['content']['blocks'], 'type'));
    }
}
