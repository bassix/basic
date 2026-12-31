<?php

declare(strict_types=1);

namespace App\Tests\Functional\Comment;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Application\SiteRepository;
use App\Tests\Support\CommentApiFixture;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
#[Group('content-v4')]
final class CommentOperationsTest extends ApiTestCase
{
    use CommentApiFixture;
    use StaffAccounts;

    public function testActivationRequiresPrivacyConfirmationAndOffRetainsComments(): void
    {
        $this->comment('Retained comment', CommentStatus::Approved);
        $states = self::getContainer()->get(ModuleStates::class);
        $states->save('comments', false);
        self::assertNotContains('comments', $this->client->request('GET', '/api/site')->toArray()['modules']);
        self::signInAs($this->client, self::staff('comment-operator@example.invalid'));
        $url = '/api/admin/modules/comments';

        $invalid = [
            ['active' => true],
            ['active' => true, 'confirmPrivacy' => false],
            ['active' => true, 'confirmPrivacy' => 'true'],
            ['active' => true, 'confirmed' => true],
        ];

        foreach ($invalid as $body) {
            $response = $this->client->request('PUT', $url, [
                'headers' => ['Origin' => 'http://localhost'],
                'json'    => $body,
            ]);
            self::assertSame(422, $response->getStatusCode());
            self::assertFalse($states->active('comments'));
        }
        $body = ['active' => true, 'confirmed' => true, 'confirmPrivacy' => true];
        self::assertSame(403, $this->client->request('PUT', $url, [
            'headers' => ['Origin' => 'https://foreign.invalid'], 'json' => $body,
        ])->getStatusCode());
        self::assertFalse($states->active('comments'));
        self::assertSame(200, $this->client->request('PUT', $url, [
            'headers' => ['Origin' => 'http://localhost'], 'json' => $body,
        ])->getStatusCode());
        self::assertSame(1, $this->client->request('GET', $this->listUrl())->toArray()['count']);
        self::assertContains('comments', $this->client->request('GET', '/api/site')->toArray()['modules']);
        self::assertSame(200, $this->client->request('PUT', $url, [
            'headers' => ['Origin' => 'http://localhost'], 'json' => ['active' => false, 'confirmed' => true],
        ])->getStatusCode());
        self::assertSame(404, $this->client->request('GET', $this->listUrl())->getStatusCode());
        self::assertNotContains('comments', $this->client->request('GET', '/api/site')->toArray()['modules']);
        self::assertSame(1, $this->client->request('GET', '/api/admin/comments?view=approved')->toArray()['total']);
        self::assertSame(1, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    public function testContentSettingsValidateAndKeepOlderClientsAndExistingPosts(): void
    {
        self::signInAs($this->client, self::staff('comment-settings@example.invalid'));
        $url = '/api/admin/settings/content';
        $original = $this->client->request('GET', $url)->toArray();
        self::assertSame([
            'defaultOpen' => true, 'customersOnly' => false, 'notifyOperator' => true,
        ], $original['comments']);
        unset($original['legal']['termsAvailable'], $original['cookieNotice']['customPrivacy'], $original['cookieNotice']['locales']);

        $body = $original;
        $body['comments'] = ['defaultOpen' => false, 'customersOnly' => false, 'notifyOperator' => false];
        $saved = $this->client->request('PUT', $url, [
            'headers' => ['Origin' => 'http://localhost'], 'json' => $body,
        ]);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $storedComments = $saved->toArray()['comments'];
        self::assertSame($body['comments'], $storedComments);
        self::assertSame('open', $this->client->request('GET', $this->listUrl())->toArray()['state']);
        self::assertFalse($this->client->request('GET', '/api/admin/pages/choices')->toArray()['commentsDefaultOpen']);
        unset($original['comments']);
        self::assertSame(200, $this->client->request('PUT', $url, [
            'headers' => ['Origin' => 'http://localhost'], 'json' => $original,
        ])->getStatusCode());
        $this->assertCommentPreferences($storedComments);

        foreach (['defaultOpen' => 'yes', 'notifyOperator' => null, 'extra' => true] as $key => $value) {
            $invalid = $body;
            $invalid['comments'][$key] = $value;
            self::assertSame(422, $this->client->request('PUT', $url, [
                'headers' => ['Origin' => 'http://localhost'], 'json' => $invalid,
            ])->getStatusCode());
        }
        $this->assertCommentPreferences($storedComments);
    }

    public function testNewPostsUseTheConfiguredDefaultWithoutClosingAnExistingPost(): void
    {
        self::signInAs($this->client, self::staff('comment-default@example.invalid'));
        $site = self::getContainer()->get(SiteRepository::class);
        $settings = $site->settings();
        self::assertNotNull($settings);
        $settings->changeComments(false, false, true);
        $site->saveSettings($settings);
        $listing = $this->createPage('listing', 'comment-default-listing');
        $post = $this->createPage('post', 'comment-default-post', $listing['entryId']);
        self::assertFalse($post['commentsOpen']);
        self::assertSame('open', $this->client->request('GET', $this->listUrl())->toArray()['state']);
    }

    public function testColdPublicReadIncludesAudienceWithinFourQueries(): void
    {
        self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        self::assertInstanceOf(\App\Tests\Support\ContentV4Kernel::class, self::$kernel);
        $counter = self::$kernel->queryCounter();
        $before = $counter->queries;
        $public = $this->client->request('GET', $this->listUrl());
        self::assertSame(200, $public->getStatusCode());
        self::assertLessThanOrEqual(4, $counter->queries - $before);
        self::assertSame('open', $public->toArray()['state']);
    }

    public function testPostSwitchUsesSaveVersionAndKeepsApprovedCommentsVisible(): void
    {
        $this->comment('Still visible when closed', CommentStatus::Approved);
        self::signInAs($this->client, self::staff('comment-post-editor@example.invalid'));
        $url = '/api/admin/pages/' . $this->post;
        $page = $this->client->request('GET', $url)->toArray();
        self::assertTrue($page['commentsOpen']);
        $body = [
            'version'      => $page['version'],
            'translations' => array_map(static function (array $row): array {
                unset($row['path'], $row['parentPath'], $row['formerPaths']);

                return $row;
            }, $page['translations']),
            'contents'     => array_map(static fn (array $row): array => ['contentId' => $row['contentId']], $page['contents']),
            'publishedAt'  => $page['publishedAt'],
            'commentsOpen' => false,
        ];
        $saved = $this->client->request('PUT', $url, [
            'headers' => ['Origin' => 'http://localhost'], 'json' => $body,
        ]);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertFalse($saved->toArray()['commentsOpen']);
        $public = $this->client->request('GET', $this->listUrl())->toArray();
        self::assertSame('closed', $public['state']);
        self::assertSame('Still visible when closed', $public['items'][0]['message']);
        self::assertSame(403, $this->client->request('POST', '/api/comments/submissions', [
            'json' => $this->payload(),
        ])->getStatusCode());
        $body['commentsOpen'] = true;
        self::assertSame(409, $this->client->request('PUT', $url, [
            'headers' => ['Origin' => 'http://localhost'], 'json' => $body,
        ])->getStatusCode());
        self::assertFalse($this->client->request('GET', $url)->toArray()['commentsOpen']);
    }

    /** @param array<string, bool> $expected */
    private function assertCommentPreferences(array $expected): void
    {
        $read = $this->client->request('GET', '/api/admin/settings/content')->toArray();
        self::assertSame($expected, $read['comments']);
    }

    /** @return array<string, mixed> */
    private function createPage(string $type, string $slug, ?string $parent = null): array
    {
        $body = [
            'type'         => $type,
            'entry'        => ['root' => 'nav:main', 'parentId' => $parent],
            'translations' => [['locale' => 'en', 'title' => 'Example', 'slug' => $slug, 'slugAutomatic' => false]],
            'contents'     => 'listing' === $type ? [] : [['new' => [
                'name'   => 'Example article',
                'type'   => 'section',
                'blocks' => [[
                    'type'         => 'text',
                    'version'      => 1,
                    'shared'       => [],
                    'translations' => ['en' => ['body' => 'Example article body.']],
                ]],
            ]]],
            ...('listing' === $type ? ['listingType' => 'blog'] : []),
        ];
        $response = $this->client->request('POST', '/api/admin/pages', [
            'headers' => ['Origin' => 'http://localhost'], 'json' => $body,
        ]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }
}
