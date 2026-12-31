<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Site\Application\CommentRulesReader;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/** The editor's existing page.write, transaction and version fence also own this switch. */
final readonly class PostCommentSettings
{
    public function __construct(private Connection $db, private CommentRulesReader $rules)
    {
    }

    public function defaultOpen(): bool
    {
        return ($this->rules)()->defaultOpen ?? true;
    }

    /** @param array<array-key, mixed> $body
     * @param array<string, mixed>|false $stored
     */
    public function save(string $id, array $body, array|false $stored): void
    {
        $post = 'post' === ($stored['type'] ?? $body['type'] ?? null);

        if (!$post && array_key_exists('commentsOpen', $body)) {
            EditorInput::fail('commentsOpen', 'unknown');
        }
        $open = array_key_exists('commentsOpen', $body)
            ? EditorInput::flag($body['commentsOpen'], 'commentsOpen')
            : (false === $stored ? $this->defaultOpen() : EditorReads::flag($stored['comments_open']));

        if ($post) {
            $this->db->update('page', ['comments_open' => $open], ['id' => $id], ['comments_open' => Types::BOOLEAN]);
        }
    }
}
