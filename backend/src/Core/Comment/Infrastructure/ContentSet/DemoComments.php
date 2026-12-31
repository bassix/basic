<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\ContentSet;

use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;

/** Explicit demo loaders only: historical conversations, no admission, mail, module or migration side effects. */
final readonly class DemoComments
{
    private const int POST_TITLE_LENGTH = 200;
    private const array NAMES = [
        'en' => ['Maya', 'Oliver', 'Grace', 'Noah', 'Amelia', 'Leo'],
        'de' => ['Johanna', 'Felix', 'Miriam', 'Tobias', 'Sabine', 'Lukas'],
        'pl' => ['Zofia', 'Piotr', 'Agnieszka', 'Michał', 'Katarzyna', 'Tomasz'],
        'fr' => ['Camille', 'Hugo', 'Inès', 'Louis', 'Manon', 'Théo'],
        'es' => ['Lucía', 'Javier', 'Carmen', 'Pablo', 'Inés', 'Diego'],
        'nl' => ['Sanne', 'Daan', 'Lotte', 'Bram', 'Noor', 'Joris'],
        'it' => ['Giulia', 'Marco', 'Elena', 'Luca', 'Chiara', 'Paolo'],
    ];

    public function __construct(
        private EntityManagerInterface $entities,
        private SiteLanguages $languages,
        private DemoCommentTexts $texts,
        private ?Clock $clock = null,
    ) {
    }

    /**
     * @param list<string>         $postIds identities from the loader, never arbitrary operator posts
     * @param array<string,string> $topics  fixture keys by post ID
     */
    public function load(array $postIds, array $topics = [], ?\DateTimeImmutable $now = null): void
    {
        if ([] === $postIds) {
            return;
        }
        $sql = 'SELECT p.id,p.published_at,t.locale,t.title FROM page p JOIN page_translation t ON t.page_id = p.id'
            . ' JOIN page_language_state s ON s.page_id = p.id AND s.locale = t.locale'
            . " WHERE p.id IN (?) AND p.type = 'post' AND p.trashed = FALSE AND s.state = 'published'"
            . ' AND p.published_at <= ? ORDER BY p.published_at DESC,p.id,t.locale';
        $now ??= $this->clock?->now() ?? throw new \LogicException('Missing demo time.');
        $rows = $this->entities->getConnection()->fetchAllAssociative($sql, [$postIds, $now], [
            ArrayParameterType::STRING,
            Types::DATETIME_IMMUTABLE,
        ]);
        $seen = [];

        foreach ($rows as $row) {
            $locale = (string) $row['locale'];

            if (!$this->languages->allows($locale)) {
                continue;
            }
            $post = (string) $row['id'];
            $messages = $this->texts->conversation($locale, $topics[$post] ?? 'references');
            $pending = isset($seen[$locale]) ? [] : $this->texts->conversation($locale, 'moderation');
            $seen[$locale] = true;
            $published = new \DateTimeImmutable((string) $row['published_at'], new \DateTimeZone('UTC'));
            $this->conversation($post, (string) $row['title'], $locale, $published, $messages, $pending, $now);
        }
        $this->entities->flush();
    }

    /**
     * @param list<string> $messages
     * @param list<string> $pending
     */
    private function conversation(
        string $post,
        string $title,
        string $locale,
        \DateTimeImmutable $published,
        array $messages,
        array $pending,
        \DateTimeImmutable $now,
    ): void {
        $approved = \count($messages);
        $count = $approved + \count($pending);
        $age = max(0, $now->getTimestamp() - $published->getTimestamp());
        $names = self::NAMES[$locale] ?? self::NAMES['en'];
        $offset = (int) hexdec(substr(hash('sha256', $title), 0, 4));

        for ($index = 0; $index < $count; ++$index) {
            $id = $this->id($post, $locale, $index);

            if ($this->entities->find(Comment::class, $id) instanceof Comment) {
                continue;
            }
            $team = 1 === $index;
            $status = match (true) {
                $index < $approved    => CommentStatus::Approved,
                $index === $count - 1 => CommentStatus::Spam,
                default               => CommentStatus::Pending,
            };
            $text = $index < $approved ? $messages[$index] : $pending[$index - $approved];
            $at = $published->modify('+' . (int) floor($age * ($index + 1) / ($count + 1)) . ' seconds');
            $comment = new Comment(
                $id,
                $post,
                mb_substr($title, 0, self::POST_TITLE_LENGTH),
                $locale,
                $index > 0 && $index < $approved ? $this->id($post, $locale, 0) : null,
                $team ? AuthorKind::Team : AuthorKind::Guest,
                null,
                $team ? 'Team' : $names[($offset + $index) % \count($names)],
                $team ? null : 'demo-' . substr($id, 0, 8) . '@example.invalid',
                $text,
                hash('sha256', $text),
                $team ? CommentStatus::Approved : CommentStatus::Pending,
                $at,
            );

            if ($comment->status() !== $status) {
                $comment->transition($comment->status(), $status, $at, null);
            }
            $this->entities->persist($comment);
        }
    }

    private function id(string $post, string $locale, int $index): string
    {
        $hex = hash('sha256', 'demo-comment:' . $post . ':' . $locale . ':' . $index);

        return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-7' . substr($hex, 13, 3)
            . '-8' . substr($hex, 17, 3) . '-' . substr($hex, 20, 12);
    }
}
