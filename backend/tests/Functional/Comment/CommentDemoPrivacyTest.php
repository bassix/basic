<?php

declare(strict_types=1);

namespace App\Tests\Functional\Comment;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Comment\Infrastructure\ContentSet\DemoComments;
use App\Core\Fixtures\BlogDemo;
use App\Core\Fixtures\ContentSetSections;
use App\Core\Fixtures\V4PostActivity;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Application\GetLegalPage;
use App\Core\Site\Application\LegalContent;
use App\Core\Site\Infrastructure\Persistence\FilesystemLegalContent;
use App\Tests\Support\CommentApiFixture;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
#[Group('content-v4')]
final class CommentDemoPrivacyTest extends ApiTestCase
{
    use CommentApiFixture;

    public function testExplicitDemoLoaderIsIdempotentAndDoesNotActivateOrSendMail(): void
    {
        $states = self::getContainer()->get(ModuleStates::class);
        $states->save('comments', false);
        $loader = self::getContainer()->get(DemoComments::class);
        $loader->load([$this->post]);
        $rows = $this->db->fetchAllAssociative('SELECT id,parent_id,author_kind,status,locale FROM post_comment WHERE locale = ?', ['en']);
        self::assertCount(6, $rows);
        self::assertSame(['en'], array_values(array_unique(array_column($rows, 'locale'))));
        self::assertSame(2, \count(array_filter($rows, static fn (array $row): bool => 'pending' === $row['status'])));
        self::assertSame(1, \count(array_filter($rows, static fn (array $row): bool => 'spam' === $row['status'])));
        self::assertSame(1, \count(array_filter($rows, static fn (array $row): bool => 'team' === $row['author_kind'])));

        foreach ($rows as $row) {
            self::assertSame('7', $row['id'][14]);

            if (null !== $row['parent_id']) {
                $parent = array_find($rows, static fn (array $parent): bool => $parent['id'] === $row['parent_id']);
                self::assertNotNull($parent);
                self::assertNull($parent['parent_id']);
                self::assertSame('approved', $parent['status']);
            }
        }
        $loader->load([$this->post]);
        self::assertSame(6, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment WHERE locale = ?', ['en']));
        self::assertSame(12, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertFalse($states->active('comments'));
    }

    public function testStandaloneSectionResolvesSetTopicsAgainstThePublishedPage(): void
    {
        $container = self::getContainer();
        $sections = ContentSetSections::standalone($container->get(EntityManagerInterface::class));
        $activity = new V4PostActivity($sections, $container->get(Clock::class));
        $activity->load('web-agency', ['blog-1' => $this->post]);
        $messages = $this->db->fetchFirstColumn("SELECT message FROM post_comment WHERE locale = 'en' AND status = 'approved' ORDER BY created_at");
        $texts = json_decode((string) file_get_contents(__DIR__ . '/../../../../fixtures/demo/comments/en.json'), true, flags: JSON_THROW_ON_ERROR);
        self::assertSame($texts['web-agency/blog-1'], $messages);
        self::assertSame(['approved' => 6, 'pending' => 4, 'spam' => 2], array_map(intval(...), $this->db->fetchAllKeyValue('SELECT status, COUNT(*) FROM post_comment GROUP BY status ORDER BY status')));
    }

    public function testBlogDemoLoadsAlongsideDevelopmentPagesWithConversationsInEveryPublishedLanguage(): void
    {
        $paths = 'SELECT locale,path FROM page_path WHERE page_id = ? ORDER BY locale,path';
        $before = $this->db->fetchAllAssociative($paths, [$this->post]);
        $loader = self::getContainer()->get(BlogDemo::class);
        self::assertTrue($loader->load());
        self::assertSame($before, $this->db->fetchAllAssociative($paths, [$this->post]));
        $sql = 'SELECT p.id,s.locale,p.published_at,COUNT(c.id) AS comments,COUNT(DISTINCT c.message) AS messages,'
            . ' MIN(c.created_at) AS first_comment,MAX(c.created_at) AS last_comment'
            . ' FROM page p JOIN page_language_state s ON s.page_id = p.id'
            . " LEFT JOIN post_comment c ON c.post_id = p.id AND c.locale = s.locale AND c.status = 'approved'"
            . " WHERE p.type = 'post' AND p.id <> ? AND s.state = 'published' AND p.published_at <= ?"
            . ' GROUP BY p.id,s.locale,p.published_at';
        $now = self::getContainer()->get(Clock::class)->now();
        $rows = $this->db->fetchAllAssociative($sql, [$this->post, $now], [
            \Doctrine\DBAL\Types\Types::STRING,
            \Doctrine\DBAL\Types\Types::DATETIME_IMMUTABLE,
        ]);
        self::assertNotEmpty($rows);
        $locales = array_unique(array_column($rows, 'locale'));
        self::assertCount(7, $locales);

        foreach ($rows as $row) {
            self::assertSame(3, (int) $row['comments']);
            self::assertSame(3, (int) $row['messages']);
            self::assertGreaterThan($row['published_at'], $row['first_comment']);
            self::assertGreaterThan($row['first_comment'], $row['last_comment']);
            self::assertLessThan($now, new \DateTimeImmutable((string) $row['last_comment']));
        }
        self::assertFalse($loader->load());
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testPrivacyTemplateIncludesCommentsOnlyWhenOnAndDoesNotRewriteOwnText(): void
    {
        $container = self::getContainer();
        // This contract owns the shipped templates; build-outs own their project overrides.
        $files = new FilesystemLegalContent(\dirname(__DIR__, 4) . '/content', projectOverrides: false);
        $container->set(LegalContent::class, $files);
        $container->get(\App\Core\Site\Infrastructure\Persistence\OperatorSeeder::class)->seed();
        $renderer = $container->get(GetLegalPage::class);
        $source = $files->find('en', 'privacy');
        self::assertNotNull($source);
        $shown = $renderer->render('en', 'privacy', $source['markdown'], $source['updatedAt']);
        self::assertNotNull($shown);
        self::assertStringContainsString('Comments on blog posts', $shown['bodyHtml']);
        self::assertStringContainsString('stay until the operator deletes the comment', $shown['bodyHtml']);
        $own = "# Our policy\n\nOur own privacy text stays as written.";
        $custom = $renderer->render('en', 'privacy', $own, $source['updatedAt']);
        self::assertNotNull($custom);
        self::assertStringNotContainsString('Comments on blog posts', $custom['bodyHtml']);
        self::assertStringContainsString('Our own privacy text stays as written.', $custom['bodyHtml']);
        $container->get(ModuleStates::class)->save('comments', false);
        $hidden = $renderer->render('en', 'privacy', $source['markdown'], $source['updatedAt']);
        self::assertNotNull($hidden);
        self::assertStringNotContainsString('Comments on blog posts', $hidden['bodyHtml']);

        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            $template = $files->find($locale, 'privacy');
            self::assertNotNull($template);
            self::assertTrue($template['template'], $locale);
            self::assertStringContainsString('<!-- section:comments -->', $template['markdown'], $locale);
            self::assertStringContainsString('<!-- /section:comments -->', $template['markdown'], $locale);
            $without = $renderer->render($locale, 'privacy', $template['markdown'], $template['updatedAt']);
            $ownWithout = $renderer->render($locale, 'privacy', $own, $template['updatedAt']);
            $container->get(ModuleStates::class)->save('comments', true);
            $with = $renderer->render($locale, 'privacy', $template['markdown'], $template['updatedAt']);
            $ownWith = $renderer->render($locale, 'privacy', $own, $template['updatedAt']);
            self::assertNotNull($with);
            self::assertNotNull($without);
            self::assertNotSame($with['bodyHtml'], $without['bodyHtml'], $locale);
            self::assertNotNull($ownWith);
            self::assertNotNull($ownWithout);
            self::assertSame($ownWithout, $ownWith, $locale . ': unmarked own text is independent of the module switch.');
            $container->get(ModuleStates::class)->save('comments', false);
        }
    }
}
