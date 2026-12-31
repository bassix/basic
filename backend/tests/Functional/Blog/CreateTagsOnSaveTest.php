<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Identity\Domain\Profile;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Event\PrePersistEventArgs;
use Doctrine\ORM\Events;
use Symfony\Contracts\HttpClient\ResponseInterface;

/** Tags typed in the editor are created in the same transaction as the content save. */
final class CreateTagsOnSaveTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testUnknownNamesAreCreatedWithTheSaveAndReusedIgnoringCase(): void
    {
        $editor = $this->editor();
        $existing = $this->send($editor, 'POST', 'tags', ['translations' => [['locale' => 'en', 'name' => 'Symfony', 'slug' => 'symfony'], ['locale' => 'de', 'name' => ' Symfony   Rahmen ', 'slug' => 'symfony-rahmen']]])->toArray();
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'newTags' => ['  Angular   Signals ', 'symfony', 'ANGULAR signals', 'symfony rahmen']]);
        self::assertSame(201, $post->getStatusCode());
        $saved = $post->toArray();
        self::assertCount(2, $saved['tagIds']);
        self::assertContains($existing['id'], $saved['tagIds']);
        self::assertSame(2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']));
        self::assertSame(7, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term_translation WHERE name = ?', ['Angular Signals']));
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM blog_term_translation WHERE slug = 'angular-signals' AND locale = 'en'"));

        $again = $this->send($editor, 'PUT', 'posts/' . $saved['id'], [...$this->post(), 'version' => $saved['version'], 'newTags' => ['angular signals', 'Extra']])->toArray();
        self::assertCount(3, $again['tagIds']);
        self::assertSame(3, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']));
    }

    public function testNewNameIsKeptWhenAnExistingTagIdIsSentToo(): void
    {
        $editor = $this->editor();
        $tag = $this->send($editor, 'POST', 'tags', ['translations' => [['locale' => 'en', 'name' => 'Topic', 'slug' => 'topic']]])->toArray();
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'tagIds' => [$tag['id']], 'newTags' => ['Topic', 'Topic 2']])->toArray();
        self::assertCount(2, $post['tagIds']);
        self::assertContains($tag['id'], $post['tagIds']);
    }

    public function testNamesOutsideTheLimitsAreRejectedBeforeAnythingIsWritten(): void
    {
        $editor = $this->editor();
        $before = (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']);
        $tooMany = array_map(static fn (int $i): string => 'tag ' . $i, range(1, 101));

        foreach ([[str_repeat('a', 101)], ['bad<script>'], ["new\nline"], ['  '], [''], [5], 'text', $tooMany, ['ok', '<b>']] as $names) {
            self::assertSame(422, $this->send($editor, 'POST', 'posts', [...$this->post(), 'newTags' => $names])->getStatusCode(), json_encode($names, \JSON_THROW_ON_ERROR));
        }
        $tag = $this->send($editor, 'POST', 'tags', ['translations' => [['locale' => 'en', 'name' => 'Seed', 'slug' => 'seed']]])->toArray();
        $room = array_map(static fn (int $i): string => 'extra ' . $i, range(1, 100));
        self::assertSame(422, $this->send($editor, 'POST', 'posts', [...$this->post(), 'tagIds' => [$tag['id']], 'newTags' => $room])->getStatusCode());
        self::assertSame($before + 1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']));
        self::assertSame(100, count($this->send($editor, 'POST', 'posts', [...$this->post(), 'newTags' => array_slice($room, 0, 100)])->toArray()['tagIds']));
    }

    public function testNewNamesWithTheSameSlugStaySeparateAndLaterReuseTheirName(): void
    {
        $editor = $this->editor();
        $before = (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']);
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'newTags' => ['C++', 'C#']]);
        self::assertSame(201, $post->getStatusCode());
        $ids = $post->toArray()['tagIds'];
        self::assertCount(2, $ids);
        self::assertSame($before + 2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']));
        self::assertSame(['C++' => 'c', 'C#' => 'c-2'], self::db()->fetchAllKeyValue("SELECT name, slug FROM blog_term_translation WHERE locale = 'en' AND name IN ('C++', 'C#') ORDER BY slug"));
        $sharp = self::db()->fetchOne("SELECT term_id FROM blog_term_translation WHERE locale = 'en' AND name = 'C#'");
        self::assertContains($sharp, $ids);

        $again = $this->send($editor, 'POST', 'posts', [...$this->post(), 'newTags' => ['c#']]);
        self::assertSame(201, $again->getStatusCode());
        self::assertSame([$sharp], $again->toArray()['tagIds']);
        self::assertSame($before + 2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']));
    }

    public function testExistingSlugCollisionsAreResolvedPerLanguage(): void
    {
        $editor = $this->editor();
        $this->send($editor, 'POST', 'tags', ['translations' => [['locale' => 'en', 'name' => 'Existing', 'slug' => 'c'], ['locale' => 'de', 'name' => 'Vorhanden', 'slug' => 'c-2']]])->toArray();
        $post = $this->send($editor, 'POST', 'posts', [...$this->post(), 'newTags' => ['C++', 'C#']]);
        self::assertSame(201, $post->getStatusCode());
        self::assertCount(2, $post->toArray()['tagIds']);
        self::assertSame(['c-2', 'c-3'], self::db()->fetchFirstColumn("SELECT slug FROM blog_term_translation WHERE locale = 'en' AND name IN ('C++', 'C#') ORDER BY slug"));
        self::assertSame(['c', 'c-3'], self::db()->fetchFirstColumn("SELECT slug FROM blog_term_translation WHERE locale = 'de' AND name IN ('C++', 'C#') ORDER BY slug"));
    }

    public function testASaveThatFailsInsideTheTransactionCreatesNoTag(): void
    {
        $editor = $this->editor();
        $before = (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']);
        $events = self::getContainer()->get(EntityManagerInterface::class)->getEventManager();
        // The post is persisted after the new tags were written, so this fails inside the save transaction.
        $failing = new class() {
            public ?\RuntimeException $failure = null;

            public function prePersist(PrePersistEventArgs $args): void
            {
                if ($args->getObject() instanceof Post) {
                    $this->failure = new \RuntimeException('Simulated failure after the tags were written.');

                    throw $this->failure;
                }
            }
        };
        $events->addEventListener(Events::prePersist, $failing);

        try {
            $status = $this->send($editor, 'POST', 'posts', [...$this->post(), 'newTags' => ['Orphan']])->getStatusCode();
        } catch (\Throwable $error) {
            self::assertSame($failing->failure, $error, 'Only the simulated failure may stand in for the HTTP 500 response.');
            $status = 500;
        } finally {
            $events->removeEventListener(Events::prePersist, $failing);
        }
        self::assertNotNull($failing->failure, 'The save must reach the failing listener after writing the tags.');
        self::assertSame(500, $status);
        self::assertSame($before, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']));
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM blog_term_translation WHERE name = 'Orphan'"));
    }

    public function testCreationNeedsTheWritePermissionAndAnAllowedOrigin(): void
    {
        $contact = $this->editor(Profile::Contact);
        $before = (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']);
        self::assertSame(403, $this->send($contact, 'POST', 'posts', [...$this->post(), 'newTags' => ['Sneaky']])->getStatusCode());
        $editor = $this->editor();
        $foreign = $editor->request('POST', '/api/admin/blog/posts', ['headers' => ['Origin' => 'https://foreign.example', 'Content-Type' => 'application/json'], 'body' => json_encode([...$this->post(), 'newTags' => ['Foreign']], \JSON_THROW_ON_ERROR)]);
        self::assertSame(403, $foreign->getStatusCode());
        self::assertSame($before, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_term WHERE kind = ?', ['tag']));
    }

    /** @return array<string, mixed> */
    private function post(): array
    {
        return ['status' => 'draft', 'publishedAt' => null, 'translations' => [['locale' => 'en', 'title' => 'Tag post', 'slug' => 'tag-post-' . bin2hex(random_bytes(3)), 'excerpt' => 'Synthetic excerpt', 'bodyMarkdown' => 'Synthetic body']]];
    }

    private function editor(Profile $profile = Profile::Editorial): Client
    {
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::signInAs($client, self::staff(uniqid('tags-', true) . '@example.org', profiles: [$profile]));

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $path, array $body = []): ResponseInterface
    {
        return $client->request($method, '/api/admin/blog/' . $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }
}
