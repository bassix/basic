<?php

declare(strict_types=1);

namespace App\Tests\Integration\Comment;

use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Content\Application\CommentPosts;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\ContentV4Kernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
#[Group('content-v4')]
final class CommentFoundationTest extends KernelTestCase
{
    public function testPublishedPortAndCommentPersistenceRetainOnlyTheirOwnData(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $now = $container->get(Clock::class)->now();
        $post = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', 'references']);
        $db->update('page', ['type' => 'post', 'published_at' => $now->modify('-1 day')], ['id' => $post], [
            'published_at' => Types::DATETIME_IMMUTABLE,
        ]);
        $db->update('page_translation', ['title' => 'private-working-title-canary'], ['page_id' => $post]);
        $port = $container->get(CommentPosts::class);
        self::assertInstanceOf(ContentV4Kernel::class, self::$kernel);
        $counter = self::$kernel->queryCounter();
        $before = $counter->queries;
        $public = $port->find($post, 'en');
        self::assertSame(1, $counter->queries - $before, 'The post boundary leaves three queries for the public thread list.');
        self::assertNotNull($public);
        self::assertSame('References', $public->title);
        self::assertSame('/en/references', $public->address);
        self::assertTrue($public->open);
        self::assertNull($port->find($post, 'fr'), 'Draft language is unavailable.');
        self::assertNull($port->find($post, 'xx'));
        self::assertNull($port->find(Uuid::v7()->toRfc4122(), 'en'));

        $comment = new Comment(
            Uuid::v7()->toRfc4122(),
            $post,
            $public->title,
            'en',
            null,
            AuthorKind::Guest,
            null,
            'Team',
            'private-guest-canary@example.invalid',
            '<script>private-message-canary</script>',
            hash('sha256', 'body'),
            CommentStatus::Pending,
            $now,
        );
        $em = $container->get(EntityManagerInterface::class);
        $em->persist($comment);
        $em->flush();
        $em->clear();
        $stored = $em->find(Comment::class, $comment->id);
        self::assertInstanceOf(Comment::class, $stored);
        self::assertSame($comment->message, $stored->message);
        self::assertSame($comment->authorEmail, $stored->authorEmail);
        self::assertSame(AuthorKind::Guest, $stored->authorKind, 'A guest named Team gets no team badge.');
        $stored->transition(CommentStatus::Pending, CommentStatus::Approved, $now, 'moderator');
        $stored->transition(CommentStatus::Approved, CommentStatus::Trash, $now, 'moderator');
        $em->flush();
        $em->clear();
        $trashed = $em->find(Comment::class, $comment->id);
        self::assertInstanceOf(Comment::class, $trashed);
        self::assertSame(CommentStatus::Approved, $trashed->priorStatus());
        $trashed->transition(CommentStatus::Trash, CommentStatus::Pending, $now, 'restorer');
        $em->flush();
        self::assertSame('pending', $db->fetchOne('SELECT status FROM post_comment WHERE id = ?', [$comment->id]));

        $db->update('page', ['comments_open' => false], ['id' => $post], ['comments_open' => Types::BOOLEAN]);
        self::assertFalse($port->find($post, 'en')?->open);

        foreach ([['trashed' => true], ['visible_from' => $now->modify('+1 day')], ['visible_until' => $now]] as $hidden) {
            $db->update('page', $hidden, ['id' => $post], [
                'trashed'       => Types::BOOLEAN,
                'visible_from'  => Types::DATETIME_IMMUTABLE,
                'visible_until' => Types::DATETIME_IMMUTABLE,
            ]);
            self::assertNull($port->find($post, 'en'));
            $db->update('page', ['trashed' => false, 'visible_from' => null, 'visible_until' => null], ['id' => $post], [
                'trashed' => Types::BOOLEAN,
            ]);
        }
        $container->get(ModuleStates::class)->save('blog', false);
        self::assertNull($port->find($post, 'en'));
        $db->delete('page', ['id' => $post]);
        self::assertSame($comment->message, $db->fetchOne('SELECT message FROM post_comment WHERE id = ?', [$comment->id]));
        self::assertNull($port->find($post, 'en'));
        self::assertFalse($container->get(ModuleGate::class)->isActive('comments'));
    }

    /** @param array<mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }
}
