<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\ContentSet;

use App\Core\Shared\Application\ContentSetSection;
use App\Core\Shared\Application\SetContext;
use App\Core\Shared\Application\SetData;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\ORM\EntityManagerInterface;

final readonly class CommentSection implements ContentSetSection
{
    private DemoComments $comments;

    public function __construct(private EntityManagerInterface $entities, ?DemoComments $comments = null)
    {
        $this->comments = $comments ?? new DemoComments($entities, new SiteLanguages(), new DemoCommentTexts());
    }

    public static function summary(): array
    {
        return [];
    }

    public static function read(string $directory, string $name, string $receipt, array $locales): SetData
    {
        // Only the v4 writers supply topics, after publication.
        return new SetConversations();
    }

    public static function inventory(SetContext $ctx, array $locales, \Closure $entry, \Closure $address, \Closure $mail): array
    {
        return [];
    }

    public static function prepare(SetContext $ctx, array $rows, \Closure $labels, \Closure $metadata, bool $writing): array
    {
        if (SetContext::ACTIVITY !== $ctx->phase || !$writing) {
            return [];
        }
        $topics = [];

        foreach ($rows['post'] as $row) {
            $topics[$row['key']] = $row['data']['topic'];
        }

        return [ModuleRegistry::COMMENTS => new SetConversations($topics)];
    }

    public static function accepts(SetData $data, string $phase): bool
    {
        return $data instanceof SetConversations && \in_array($phase, [SetContext::INITIAL, SetContext::ACTIVITY, SetContext::INVENTORY, SetContext::REMOVE], true);
    }

    public function key(): string
    {
        return ModuleRegistry::COMMENTS;
    }

    public function order(): int
    {
        return 200;
    }

    public function validate(SetData $section, SetContext $ctx): void
    {
        if ($ctx->noActivity && [] !== $ctx->removedPages && false !== $this->entities->getConnection()->fetchOne(
            'SELECT 1 FROM post_comment c JOIN page p ON p.id = c.post_id WHERE c.post_id IN (?) LIMIT 1',
            [$ctx->removedPages],
            [ArrayParameterType::STRING],
        )) {
            throw new \RuntimeException('Cannot remove a post with comments under --no-activity. Keep the post in the set. Nothing was changed.');
        }
    }

    public function load(SetData $section, SetContext $ctx): void
    {
        if (!$section instanceof SetConversations || SetContext::ACTIVITY !== $ctx->phase || [] === $section->topics) {
            return;
        }
        $topics = [];

        foreach ($section->topics as $key => $topic) {
            $topics[$ctx->page($key)] = $topic;
        }
        $this->comments->load(array_keys($topics), $topics, $ctx->now);
    }

    public function prune(SetData $section, SetContext $ctx): void
    {
        // Conversations have no independent activity receipts.
    }
}
