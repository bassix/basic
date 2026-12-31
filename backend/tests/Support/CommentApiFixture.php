<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\NullLogger;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

/** One kernel and published post fixture for each comment API test class. */
trait CommentApiFixture
{
    use FormTokenHelpers;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;
    private Connection $db;
    private string $post;

    protected function setUp(): void
    {
        parent::setUp();
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $container = self::getContainer();
        $definitions = StarterModules::effective();

        foreach ($this->enabledCommentModules() as $module) {
            $definition = $definitions[$module] ?? throw new \LogicException('Comment test module is missing.');
            self::assertArrayHasKey($module, $definitions);
            $definitions[$module] = array_replace($definition, ['available' => true, 'default' => true]);
        }
        $container->set(ModuleGate::class, new ModuleGate($definitions, $container->get(ModuleStates::class), new NullLogger()));
        $container->get(DevelopmentPages::class)->load();
        $this->db = $container->get(Connection::class);
        $sql = 'SELECT page_id FROM page_path WHERE locale = ? AND path = ?';
        $this->post = (string) $this->db->fetchOne($sql, ['en', 'references']);
        $now = $container->get(Clock::class)->now();
        $this->db->update('page', ['type' => 'post', 'published_at' => $now->modify('-1 day')], ['id' => $this->post], [
            'published_at' => Types::DATETIME_IMMUTABLE,
        ]);
    }

    /** @param array<mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @return list<string> */
    protected function enabledCommentModules(): array
    {
        return ['comments'];
    }

    private function comment(
        string $text,
        CommentStatus $status = CommentStatus::Pending,
        ?string $parent = null,
        AuthorKind $kind = AuthorKind::Guest,
        ?\DateTimeImmutable $at = null,
    ): Comment {
        $now = $at ?? self::getContainer()->get(Clock::class)->now();
        $initial = CommentStatus::Approved === $status ? CommentStatus::Pending : $status;
        $initial = CommentStatus::Trash === $initial ? CommentStatus::Pending : $initial;
        $comment = new Comment(
            Uuid::v7()->toRfc4122(),
            $this->post,
            'References',
            'en',
            $parent,
            $kind,
            AuthorKind::Customer === $kind ? 'private-account-canary' : null,
            'Team',
            AuthorKind::Guest === $kind ? 'private-address-canary@example.invalid' : null,
            $text,
            hash('sha256', $text),
            AuthorKind::Team === $kind ? CommentStatus::Approved : $initial,
            $now,
        );

        if ($comment->status() !== $status) {
            $comment->transition($comment->status(), $status, $now, null);
        }
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($comment);
        $em->flush();

        return $comment;
    }

    /** @param array<string, mixed> $changes
     * @return array<string, mixed>
     */
    private function payload(array $changes = []): array
    {
        return array_replace([
            'post'    => $this->post,
            'locale'  => 'en',
            'name'    => 'A reader',
            'email'   => 'guest@example.org',
            'message' => 'A thoughtful comment.',
            'hp'      => '',
        ] + self::forge(self::now() - 3, self::now() - 3, 'comment'), $changes);
    }

    private function listUrl(int $page = 1): string
    {
        return '/api/comments?' . http_build_query(['post' => $this->post, 'locale' => 'en', 'comments' => $page]);
    }
}
