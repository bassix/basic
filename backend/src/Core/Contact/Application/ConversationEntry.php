<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/**
 * The name of one entry of a conversation: `kind:id`. Replies and the other entries are stored apart, and the browser chooses
 * the id of what it writes, so the id alone can name two entries (#3012).
 */
final readonly class ConversationEntry
{
    private const string FORM = '/^(customerReply|reply|note|status|assignment|trash|restore):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/iD';

    private function __construct(public string $id, public bool $isReply)
    {
    }

    public static function named(string $name): ?self
    {
        return 1 === preg_match(self::FORM, $name, $part) ? new self(strtolower($part[2]), \in_array($part[1], ['customerReply', 'reply'], true)) : null;
    }
}
